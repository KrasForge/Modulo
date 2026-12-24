package com.modulo.integrations.mcp;

import com.modulo.integrations.praxis.PraxisCredentials;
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
import javax.net.ssl.SSLParameters;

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
    var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
        .followRedirects(HttpClient.Redirect.NEVER).version(HttpClient.Version.HTTP_1_1);
    if (!settings.caFile().isBlank()) {
      var parameters = new SSLParameters();
      parameters.setEndpointIdentificationAlgorithm("HTTPS");
      builder.sslContext(PraxisCredentials.sslContext(name, settings.caFile(), settings.clientCertFile(), settings.clientKeyFile()))
          .sslParameters(parameters);
    }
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
