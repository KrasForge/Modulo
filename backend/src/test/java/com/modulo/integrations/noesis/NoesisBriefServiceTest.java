package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class NoesisBriefServiceTest {
    private final AtomicReference<String> authorization = new AtomicReference<>();
    private HttpServer server;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/kb/brief", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            byte[] body = "{\"data\":{\"markdown\":\"# Brief\",\"meta\":{\"kept\":3}}}".getBytes();
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private NoesisBriefService.Brief fetch(String apiKey) {
        return new NoesisBriefService("http://127.0.0.1:" + server.getAddress().getPort() + "/", apiKey).fetchBrief("technology", null);
    }

    @Test
    void sendsTheConfiguredApiKey() {
        assertEquals(3, fetch("nn_key").itemCount());
        assertEquals("Bearer nn_key", authorization.get());
    }

    @Test
    void sendsNoHeaderWithoutAKey() {
        assertEquals("ok", fetch(" ").status());
        assertNull(authorization.get());
    }
}
