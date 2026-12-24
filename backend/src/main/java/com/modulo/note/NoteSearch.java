package com.modulo.note;

import jakarta.persistence.EntityManager;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.hibernate.dialect.PostgreSQLDialect;
import org.hibernate.engine.spi.SessionFactoryImplementor;
import org.springframework.stereotype.Component;

/** Finds notes by their text with the index of PostgreSQL (V43). H2 has none, so callers keep their own query for it. */
@Component
public class NoteSearch {
  /** Hits that are counted. A page beyond them is still found, but its total is only what was read. */
  public static final int COUNTED = 1000;

  public record Filter(List<String> anyTag, LocalDateTime from, LocalDateTime to) {
    static final Filter NONE = new Filter(List.of(), null, null);

    boolean none() {
      return (anyTag == null || anyTag.isEmpty()) && from == null && to == null;
    }
  }

  private final EntityManager entities;

  public NoteSearch(EntityManager entities) {
    this.entities = entities;
  }

  /** Ids of the owner's notes that contain the text, last changed first. Empty if this database has no text index. */
  public Optional<List<Long>> ids(long owner, String text, Filter filter, int most) {
    var dialect = entities.getEntityManagerFactory().unwrap(SessionFactoryImplementor.class).getJdbcServices().getDialect();
    if (!(dialect instanceof PostgreSQLDialect)) return Optional.empty();
    Map<String, Object> values = new HashMap<>(Map.of("owner", owner, "text", text, "most", most));
    var sql = new StringBuilder();
    if (filter.none()) {
      sql.append("select hit.note_id from application.search_notes(:owner, cast(:text as text), :most) "
          + "with ordinality as hit(note_id, place) order by hit.place");
    } else {
      sql.append("select n.note_id from application.notes n where n.user_id = :owner "
          + "and n.note_id in (select hit.note_id from application.search_notes(:owner, cast(:text as text), null) hit)");
      if (filter.anyTag() != null && !filter.anyTag().isEmpty()) {
        sql.append(" and exists (select 1 from application.note_tags nt join application.tags t on t.tag_id = nt.tag_id "
            + "where nt.note_id = n.note_id and t.name in (:tags))");
        values.put("tags", filter.anyTag());
      }
      if (filter.from() != null) {
        sql.append(" and n.updated_at >= :from");
        values.put("from", filter.from());
      }
      if (filter.to() != null) {
        sql.append(" and n.updated_at <= :to");
        values.put("to", filter.to());
      }
      sql.append(" order by n.updated_at desc nulls last, n.note_id desc limit :most");
    }
    var query = entities.createNativeQuery(sql.toString(), Long.class);
    values.forEach(query::setParameter);
    @SuppressWarnings("unchecked")
    List<Long> found = query.getResultList();
    return Optional.of(found);
  }

  /** The notes in the order of their ids. */
  static List<Note> inOrder(List<Long> ids, List<Note> notes) {
    var place = new HashMap<Long, Integer>();
    for (Long id : ids) place.put(id, place.size());
    return notes.stream().sorted(Comparator.comparing(note -> place.get(note.getId()))).toList();
  }
}
