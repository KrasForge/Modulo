package com.modulo.task;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Method;
import org.junit.jupiter.api.Test;
import org.springframework.data.jpa.repository.Query;

/** Tasks have no tenant filter of their own, so each query has to name the owner. Needs no database. */
class TaskOwnershipTest {

    @Test
    void everyQueryNamesTheOwner() {
        int queries = 0;
        for (Method method : TaskRepository.class.getDeclaredMethods()) {
            if (method.isSynthetic()) continue; // added by the coverage agent
            Query query = method.getAnnotation(Query.class);
            if (query == null) {
                assertThat(method.getName()).as("derived query").containsPattern("(By|And)UserId(And|OrderBy|$)");
            } else {
                assertThat(query.value()).as(method.getName()).containsPattern("\\bt\\.userId = :\\w+");
            }
            queries++;
        }
        assertThat(queries).isGreaterThan(10);
    }
}
