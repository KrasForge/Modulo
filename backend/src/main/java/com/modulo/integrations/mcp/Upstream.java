package com.modulo.integrations.mcp;

import com.modulo.integrations.noesis.NoesisTls;
import com.modulo.observability.HttpTracing;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Set;

/** The connection to one other system of the owner: its address, Modulo's token and, if set, mutual TLS. */
public final class Upstream {
  private final URI address;
  private final Path token;
  private final HttpClient http;

  /** A wrong setting stops the start. */
  public Upstream(String name, McpClient.Settings settings) {
    this.address = URI.create(settings.url().strip());
    boolean local = address.getHost() != null && Set.of("localhost", "127.0.0.1", "[::1]").contains(address.getHost());
    if (address.getHost() == null || address.getUserInfo() != null
        || !("https".equals(address.getScheme()) || local && "http".equals(address.getScheme()))) {
      throw new IllegalStateException(name + ": the URL must be https, or http on this machine");
    }
    if (settings.tokenFile().isBlank()) throw new IllegalStateException(name + ": a token file is needed");
    this.token = Path.of(settings.tokenFile());
    var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5));
    NoesisTls.configure(builder, name, address,
        new NoesisTls.Settings(settings.caFile(), settings.clientCertFile(), settings.clientKeyFile()));
    this.http = builder.build();
  }

  public String host() {
    return address.getHost();
  }

  /** A request with the token, which is read each time so that a new one needs no restart. */
  public HttpRequest.Builder request(String path) throws IOException {
    return HttpRequest.newBuilder(path.isEmpty() ? address : address.resolve(path))
        .header("Authorization", "Bearer " + Files.readString(token).strip());
  }

  public <T> HttpResponse<T> send(HttpRequest request, HttpResponse.BodyHandler<T> body) throws IOException, InterruptedException {
    return HttpTracing.send(http, request, body);
  }
}
