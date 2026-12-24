package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.UUID;

/** One decision another system waits for; see V39__Reviewer_inbox_cards.sql. */
public record InboxCard(UUID id, long ownerId, String source, String externalId, String kind, String title,
    String summary, String artifactRef, String artifactSha256, JsonNode payload, long revision, String state,
    Instant createdAt, Instant updatedAt) {}
