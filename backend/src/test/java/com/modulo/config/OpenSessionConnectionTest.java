package com.modulo.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.modulo.user.UserRepository;
import com.zaxxer.hikari.HikariDataSource;
import jakarta.persistence.EntityManagerFactory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.orm.jpa.support.OpenEntityManagerInViewInterceptor;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.request.ServletWebRequest;

/**
 * Every request keeps its Hibernate session open to the end. If the session kept its connection too,
 * requests that also use JdbcTemplate would need two, and twenty of them at once would wait for each
 * other until the pool times out.
 */
@DataJpaTest(properties = "spring.datasource.url=jdbc:h2:mem:opensession")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class OpenSessionConnectionTest {

    @Autowired private EntityManagerFactory entityManagers;
    @Autowired private UserRepository users;
    @Autowired private HikariDataSource pool;

    @Test
    void aRequestReturnsItsConnectionAfterEachQuery() throws Exception {
        var openInView = new OpenEntityManagerInViewInterceptor();
        openInView.setEntityManagerFactory(entityManagers);
        var request = new ServletWebRequest(new MockHttpServletRequest());
        openInView.preHandle(request);
        try {
            assertTrue(users.findByOidcSubject("nobody").isEmpty());
            assertEquals(0, pool.getHikariPoolMXBean().getActiveConnections());
        } finally {
            openInView.afterCompletion(request, null);
        }
    }
}
