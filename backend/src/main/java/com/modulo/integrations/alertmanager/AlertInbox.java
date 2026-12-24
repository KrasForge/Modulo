package com.modulo.integrations.alertmanager;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxCard;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.inbox.InboxConnector;
import com.modulo.inbox.InboxService.Receipt;
import com.modulo.integrations.praxis.PraxisEvidence;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Alerts that fire in Prometheus' Alertmanager, such as a failed restore. Modulo asks, so
 * Alertmanager needs no credential for Modulo, and a card goes when its alert does.
 */
@Component
public class AlertInbox implements InboxConnector {
  /** Nobody has to look at these. A watchdog, which always fires, carries one of them. */
  private static final Set<String> QUIET = Set.of("info", "none");
  private static final int MOST_BYTES = 8 << 20;
  private final ObjectMapper json;
  private final URI alerts;
  private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(5)).build();

  public AlertInbox(ObjectMapper json, @Value("${modulo.inbox.alertmanager.url:}") String url) {
    this.json = json;
    this.alerts = url.isBlank() ? null
        : URI.create(url.strip().replaceFirst("/+$", "") + "/api/v2/alerts?active=true&silenced=false&inhibited=false");
  }

  @Override public String source() {
    return "alertmanager";
  }

  @Override public boolean polled() {
    return alerts != null;
  }

  /** The answer is always complete, so a card without an alert in it is over. */
  @Override public Page poll(long cursor) {
    var firing = firing();
    return new Page(List.copyOf(firing.values()), id -> !firing.containsKey(id), cursor, false);
  }

  @Override public Optional<NewCard> current(InboxCard card) {
    return Optional.ofNullable(firing().get(card.externalId()));
  }

  /** The decision says that somebody has seen the alert. It neither silences nor resolves it. */
  @Override public boolean takes(String kind, String outcome) {
    return false;
  }

  @Override public void deliver(InboxCard card, Receipt receipt) {
    throw new Refused("Alertmanager takes no decisions");
  }

  private Map<String, NewCard> firing() {
    var found = new LinkedHashMap<String, NewCard>();
    for (JsonNode alert : ask()) {
      String id = alert.path("fingerprint").asText();
      if (id.isBlank() || !alert.path("labels").isObject()) throw new IllegalStateException("not an answer of Alertmanager");
      if (!QUIET.contains(alert.path("labels").path("severity").asText())) found.put(id, card(id, alert));
    }
    return found;
  }

  private JsonNode ask() {
    if (alerts == null) throw new IllegalStateException("modulo.inbox.alertmanager.url is not set");
    try {
      var answer = http.send(HttpRequest.newBuilder(alerts).timeout(Duration.ofSeconds(10)).build(), BodyHandlers.ofInputStream());
      try (InputStream body = answer.body()) {
        if (answer.statusCode() != 200) throw new IllegalStateException("Alertmanager answered " + answer.statusCode());
        byte[] text = body.readNBytes(MOST_BYTES + 1);
        if (text.length > MOST_BYTES) throw new IllegalStateException("Alertmanager sent more than " + MOST_BYTES + " bytes");
        JsonNode list = json.readTree(text);
        if (!list.isArray()) throw new IllegalStateException("not an answer of Alertmanager");
        return list;
      }
    } catch (IOException unreachable) {
      throw new IllegalStateException("Alertmanager: " + unreachable, unreachable);
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException("interrupted", stopped);
    }
  }

  /** The digest covers what fires and since when. The texts may hold a changing number and do not count. */
  private NewCard card(String id, JsonNode alert) {
    ObjectNode artifact = json.createObjectNode();
    artifact.set("labels", alert.path("labels"));
    artifact.set("startsAt", alert.path("startsAt"));
    ObjectNode payload = artifact.deepCopy();
    payload.set("annotations", alert.path("annotations"));
    JsonNode labels = alert.path("labels"), texts = alert.path("annotations");
    String name = labels.path("alertname").asText("Alert"), severity = labels.path("severity").asText();
    String summary = texts.path("summary").asText(), description = texts.path("description").asText();
    return new NewCard(source(), id, "operational_alert",
        InboxCards.fit((severity.isEmpty() ? "" : severity + ": ") + (summary.isBlank() ? name : summary), 300),
        InboxCards.fit(description.isBlank() ? name : description, 4000), InboxCards.fit("alert " + name, 512),
        PraxisEvidence.digest(artifact), payload);
  }
}
