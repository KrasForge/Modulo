package com.modulo.link;

import com.modulo.note.Note;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

/**
 * Every query fetches both notes with their tags: links are turned into JSON after the session has ended.
 * The links of a note come from a subquery, because Hibernate writes an OR over both ends as a condition on
 * the two joined notes. PostgreSQL then joins all links before it can choose.
 */
@Repository
public interface NoteLinkRepository extends JpaRepository<NoteLink, UUID> {
    /** A link without the two notes. */
    record Ends(UUID id, String linkType, Long sourceNoteId, Long targetNoteId) {}

    @Query("SELECT new com.modulo.link.NoteLinkRepository$Ends(nl.id, nl.linkType, s.id, t.id) FROM NoteLink nl JOIN nl.sourceNote s JOIN nl.targetNote t WHERE nl.id > :after AND s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId} ORDER BY nl.id")
    List<Ends> findEndsAfter(@Param("after") UUID after, org.springframework.data.domain.Limit limit);

    @Override
    @Query("SELECT nl FROM NoteLink nl JOIN FETCH nl.sourceNote s LEFT JOIN FETCH s.tags JOIN FETCH nl.targetNote t LEFT JOIN FETCH t.tags WHERE s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId}")
    List<NoteLink> findAll();
    @Override
    @Query("SELECT nl FROM NoteLink nl JOIN FETCH nl.sourceNote s LEFT JOIN FETCH s.tags JOIN FETCH nl.targetNote t LEFT JOIN FETCH t.tags WHERE nl.id = :id AND s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId}")
    java.util.Optional<NoteLink> findById(@Param("id") UUID id);

    
    @Query("SELECT nl FROM NoteLink nl JOIN FETCH nl.sourceNote s LEFT JOIN FETCH s.tags JOIN FETCH nl.targetNote t LEFT JOIN FETCH t.tags WHERE s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId} AND nl.id IN (SELECT l.id FROM NoteLink l WHERE l.sourceNote = :note OR l.targetNote = :note)")
    List<NoteLink> findBySourceNoteOrTargetNote(@Param("note") Note note);
    
    @Query("SELECT nl FROM NoteLink nl JOIN FETCH nl.sourceNote s LEFT JOIN FETCH s.tags JOIN FETCH nl.targetNote t LEFT JOIN FETCH t.tags WHERE s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId} AND (nl.sourceNote.id = :noteId)")
    List<NoteLink> findBySourceNoteId(@Param("noteId") Long noteId);
    
    @Query("SELECT nl FROM NoteLink nl JOIN FETCH nl.sourceNote s LEFT JOIN FETCH s.tags JOIN FETCH nl.targetNote t LEFT JOIN FETCH t.tags WHERE s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId} AND (nl.targetNote.id = :noteId)")
    List<NoteLink> findByTargetNoteId(@Param("noteId") Long noteId);
    
    @Query("SELECT nl FROM NoteLink nl JOIN FETCH nl.sourceNote s LEFT JOIN FETCH s.tags JOIN FETCH nl.targetNote t LEFT JOIN FETCH t.tags WHERE s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId} AND (nl.sourceNote.id = :sourceId AND nl.targetNote.id = :targetId)")
    List<NoteLink> findBySourceNoteIdAndTargetNoteId(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);
    
    @Query("SELECT nl FROM NoteLink nl JOIN FETCH nl.sourceNote s LEFT JOIN FETCH s.tags JOIN FETCH nl.targetNote t LEFT JOIN FETCH t.tags WHERE s.userId = :#{tenant.ownerId} AND t.userId = :#{tenant.ownerId} AND (nl.linkType = :linkType)")
    List<NoteLink> findByLinkType(@Param("linkType") String linkType);
}
