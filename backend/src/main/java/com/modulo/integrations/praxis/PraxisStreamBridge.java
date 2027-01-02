package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import java.io.Closeable;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Follows every submitted Praxis process and fans its events out to the owner (MODULO-01).
 *
 * <p>Consumers read {@code GET /v1/processes/{id}/events?after=last_cursor} and store each event
 * with {@link PraxisStreamStore#append}; a killed backend resumes after the last committed event
 * once its lease expires. The deliverer pushes outbox rows to {@code /user/queue/praxis}
 * at least once; each row carries its outbox id, so clients drop repeats and fetch gaps from
 * {@code GET /api/praxis/stream}. Not active in the {@code test} profile; tests drive
 * {@link #supervise()} and {@link #deliver()} directly.
 */
@Component
@org.springframework.context.annotation.Profile("!test")
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name = "modulo.praxis.enabled", havingValue = "true")
public class PraxisStreamBridge {
  static final int MAX_CONSUMERS = 16;
  static final Set<Integer> PERMANENT = Set.of(403, 404, 410);
  private final ObjectProvider<PraxisClient> clients;
  private final PraxisStreamStore store;
  private final SimpMessagingTemplate messaging;
  private final TransactionTemplate transactions;
  private final ObjectMapper json;
  private final String instance = "modulo-" + UUID.randomUUID();
  private final Map<String, Closeable> running = new ConcurrentHashMap<>();
  private final AtomicInteger active = new AtomicInteger();
  private final ExecutorService consumers = Executors.newFixedThreadPool(MAX_CONSUMERS, runnable -> {
    Thread thread = new Thread(runnable, "praxis-bridge");
    thread.setDaemon(true);
    return thread;
  });
  private long leaseSeconds = 30;
  private long retentionDays = 7;
  private List<PraxisFinishHook> finishHooks = List.of();

  @org.springframework.beans.factory.annotation.Autowired(required = false)
  void setFinishHooks(List<PraxisFinishHook> hooks) {
    finishHooks = hooks == null ? List.of() : hooks;
  }

  public PraxisStreamBridge(ObjectProvider<PraxisClient> clients, PraxisStreamStore store,
      SimpMessagingTemplate messaging, PlatformTransactionManager manager, ObjectMapper json) {
    this.clients = clients;
    this.store = store;
    this.messaging = messaging;
    this.transactions = new TransactionTemplate(manager);
    this.json = json;
  }

  void setLeaseSeconds(long seconds) { this.leaseSeconds = seconds; }

  String instance() { return instance; }

  @Scheduled(fixedDelayString = "${modulo.praxis.bridge-delay-ms:1000}")
  public void supervise() {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) return;
    store.renew(instance, leaseSeconds);
    for (PraxisStreamStore.Cursor cursor : store.claim(instance, MAX_CONSUMERS - active.get(), leaseSeconds)) {
      active.incrementAndGet();
      consumers.execute(() -> {
        try {
          consume(client, cursor);
        } finally {
          active.decrementAndGet();
        }
      });
    }
  }

  void consume(PraxisClient client, PraxisStreamStore.Cursor cursor) {
    String key = cursor.ownerId() + "/" + cursor.processId();
    try (PraxisClient.EventStream stream = client.events(cursor.processId(), cursor.lastCursor(), false, cursor.onBehalfOf())) {
      running.put(key, stream);
      Optional<PraxisClient.Event> next;
      while ((next = stream.next()).isPresent()) {
        PraxisClient.Event event = next.get();
        if (!store.append(instance, cursor, event.cursor(), event.event())) return;  // lease lost: another backend owns it
      }
      store.finish(instance, cursor);
      if (!finishHooks.isEmpty()) {
        try {
          var ended = client.inspect(cursor.processId(), cursor.onBehalfOf());
          String state = ended.path("state").asText();
          boolean completed = "completed".equals(state);
          if (completed || "failed".equals(state) || "cancelled".equals(state)) {
            for (PraxisFinishHook hook : finishHooks) {
              try {
                if (completed) hook.onFinished(cursor.ownerId(), cursor.processId(), ended);
                else hook.onFailed(cursor.ownerId(), cursor.processId(), ended);
              } catch (RuntimeException hookFailure) {
                org.slf4j.LoggerFactory.getLogger(PraxisStreamBridge.class)
                    .warn("Finish hook failed for process {}: {}", cursor.processId(), hookFailure.toString());
              }
            }
          }
        } catch (RuntimeException inspectFailure) {
          org.slf4j.LoggerFactory.getLogger(PraxisStreamBridge.class)
              .warn("Could not inspect finished process {}: {}", cursor.processId(), inspectFailure.toString());
        }
      }
    } catch (PraxisException refused) {
      if (PERMANENT.contains(refused.status())) store.fail(instance, cursor, refused.code());
      else store.retry(instance, cursor, refused.code());
    } catch (IOException | RuntimeException interrupted) {
      store.retry(instance, cursor, "praxis_stream_interrupted");
    } finally {
      running.remove(key);
    }
  }

  @Scheduled(fixedDelayString = "${modulo.praxis.delivery-delay-ms:500}")
  public void deliver() {
    transactions.executeWithoutResult(status -> {
      for (PraxisStreamStore.Delivery delivery : store.undelivered(200)) {
        try {
          Map<String, Object> message = new LinkedHashMap<>();
          message.put("id", delivery.id());
          message.put("processId", delivery.processId());
          message.put("cursor", delivery.cursor());
          message.put("type", delivery.type());
          message.put("event", json.readTree(delivery.event()));
          messaging.convertAndSendToUser(Long.toString(delivery.ownerId()), "/queue/praxis", message);
          store.delivered(delivery.id());
        } catch (IOException | RuntimeException unavailable) {
          store.deliveryFailed(delivery.id());
        }
      }
    });
  }

  @Scheduled(cron = "${modulo.praxis.bridge-cleanup-cron:0 17 3 * * *}")
  public void cleanup() {
    store.cleanup(retentionDays);
  }

  /** A graceful stop hands the streams back at once; a kill leaves them to lease expiry. */
  @PreDestroy
  public void stop() {
    consumers.shutdownNow();
    for (Closeable stream : running.values()) {
      try { stream.close(); } catch (IOException ignored) { /* already closed */ }
    }
    store.release(instance);
  }

  /** Simulates a crash in tests: threads die, nothing is released. */
  void kill() {
    consumers.shutdownNow();
    for (Closeable stream : running.values()) {
      try { stream.close(); } catch (IOException ignored) { /* already closed */ }
    }
  }
}
