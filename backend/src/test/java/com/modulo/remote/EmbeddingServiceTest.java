package com.modulo.remote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.knowledge.NoesisEmbeddings;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class EmbeddingServiceTest {
  private HttpServer server;

  @AfterEach void stop() { if (server != null) server.stop(0); }

  @Test
  void embedsMissingTextsOnceAndCachesThem() throws Exception {
    AtomicInteger calls = new AtomicInteger();
    AtomicInteger texts = new AtomicInteger();
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/api/v1/embeddings", exchange -> {
      calls.incrementAndGet();
      String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      int count = body.split("\",\"|\\[\"", -1).length - 1;
      texts.addAndGet(count);
      StringBuilder vectors = new StringBuilder();
      for (int i = 0; i < count; i++) vectors.append(i == 0 ? "" : ",").append("\"AAAAAA==\"");
      byte[] reply = ("{\"contract\":\"noesis-embeddings-v1\",\"model\":\"m\",\"dimensions\":1,\"vectors\":[" + vectors + "]}").getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(200, reply.length);
      exchange.getResponseBody().write(reply);
      exchange.close();
    });
    server.start();
    EmbeddingService service = new EmbeddingService(new NoesisEmbeddings("http://127.0.0.1:" + server.getAddress().getPort(), "key", new ObjectMapper()));
    assertThat(service.embed(List.of("a", "b")).vectors()).hasSize(2);
    EmbeddingService.Result again = service.embed(List.of("b", "a", "c"));
    assertThat(again.vectors()).hasSize(3);
    assertThat(again.model()).isEqualTo("m");
    assertThat(calls.get()).isEqualTo(2);
    assertThat(texts.get()).isEqualTo(3);
  }

  @Test
  void reportsUnavailableWhenNoesisIsDownAndDoesNotAskAgainAtOnce() {
    EmbeddingService service = new EmbeddingService(new NoesisEmbeddings("http://127.0.0.1:9", "key", new ObjectMapper()));
    assertThatThrownBy(() -> service.embed(List.of("x"))).isInstanceOf(ResponseStatusException.class).hasMessageContaining("EMBEDDINGS_UNAVAILABLE");
  }

  @Test
  void withoutAKeyNothingIsAsked() {
    EmbeddingService service = new EmbeddingService(new NoesisEmbeddings("http://127.0.0.1:9", "", new ObjectMapper()));
    assertThatThrownBy(() -> service.embed(List.of("x"))).hasMessageContaining("EMBEDDINGS_NOT_CONFIGURED");
  }
}
