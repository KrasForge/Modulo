package com.modulo.attachment;

import com.modulo.note.Note;
import com.modulo.note.NoteRepository;
import com.modulo.util.LogSanitizer;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.time.LocalDateTime;
import java.util.List;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class AttachmentService {
    
    private static final Logger log = LoggerFactory.getLogger(AttachmentService.class);

    private final AttachmentStore store;
    private final AttachmentRepository attachmentRepository;
    private final NoteRepository noteRepository;
    @Autowired private com.modulo.security.AuthenticatedUserService users;

    private Note requireNote(Long id) {
        return noteRepository.findByIdAndUserId(id, users.requireUserId()).orElseThrow(() ->
            new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Note not found"));
    }
    private Attachment requireAttachment(Long id) {
        return attachmentRepository.findByIdAndNoteUserId(id, users.requireUserId()).orElseThrow(() ->
            new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Attachment not found"));
    }


    @Value("${modulo.attachments.max-file-size:10485760}") // 10MB default
    private long maxFileSize;

    @Value("${modulo.attachments.allowed-content-types:image/jpeg,image/png,image/gif,image/webp,application/pdf,text/plain,text/markdown,message/rfc822,audio/webm,audio/ogg,audio/mpeg,audio/mp4,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document}")
    private String allowedContentTypes;

    public AttachmentUploadResponse uploadAttachment(MultipartFile file, Long noteId, String uploadedBy) {
        return uploadAttachment(file, noteId, uploadedBy, null);
    }

    /** With a key the same file sent again is answered with the attachment there is, also when it was deleted since. */
    public AttachmentUploadResponse uploadAttachment(MultipartFile file, Long noteId, String uploadedBy, String key) {
        uploadedBy = users.actor();
        requireNote(noteId);
        try {
            if (key != null) {
                var before = attachmentRepository.findByNoteIdAndClientKey(noteId, key);
                if (before.isPresent()) return stored(before.get());
            }
            // Validate file
            validateFile(file);

            // Check if note exists
            Note note = requireNote(noteId);

            String storedName;
            try (var bytes = file.getInputStream()) {
                storedName = store.save(noteId, file.getOriginalFilename(), bytes);
            }

            Attachment attachment = Attachment.builder()
                    .originalFilename(file.getOriginalFilename())
                    .blobName(storedName)
                    .contentType(file.getContentType())
                    .fileSize(file.getSize())
                    .containerName(AttachmentStore.CONTAINER)
                    .blobUrl(AttachmentStore.url(noteId, storedName))
                    .uploadedBy(uploadedBy)
                    .note(note)
                    .isActive(true)
                    .build();
            attachment.setClientKey(key);
            try {
                attachment = attachmentRepository.save(attachment);
            } catch (RuntimeException failure) {
                store.delete(noteId, storedName); // no row will ever point at these bytes
                if (key != null && failure instanceof DataIntegrityViolationException) {
                    var first = attachmentRepository.findByNoteIdAndClientKey(noteId, key);
                    if (first.isPresent()) return stored(first.get());
                }
                throw failure;
            }
            log.info("Attachment stored: {}", LogSanitizer.sanitize(storedName));

            return stored(attachment);

        } catch (IOException e) {
            log.error("Error uploading file: {}", LogSanitizer.sanitizeMessage(e.getMessage()), e);
            return AttachmentUploadResponse.builder()
                    .message("Error uploading file: " + e.getMessage())
                    .success(false)
                    .build();
        } catch (Exception e) {
            if (e instanceof org.springframework.web.server.ResponseStatusException) throw (org.springframework.web.server.ResponseStatusException) e;
            log.error("Unexpected error uploading file: {}", LogSanitizer.sanitizeMessage(e.getMessage()), e);
            return AttachmentUploadResponse.builder()
                    .message("Unexpected error: " + e.getMessage())
                    .success(false)
                    .build();
        }
    }

    private static AttachmentUploadResponse stored(Attachment attachment) {
        return AttachmentUploadResponse.builder()
                .attachmentId(attachment.getId())
                .originalFilename(attachment.getOriginalFilename())
                .blobUrl(attachment.getBlobUrl())
                .cdnUrl(attachment.getCdnUrl())
                .fileSize(attachment.getFileSize())
                .contentType(attachment.getContentType())
                .message("File uploaded successfully")
                .success(true)
                .build();
    }

    public List<AttachmentDto> getAttachmentsByNoteId(Long noteId) {
        requireNote(noteId);
        return attachmentRepository.findByNoteIdAndIsActiveTrue(noteId)
                .stream()
                .map(this::convertToDto)
                .collect(Collectors.toList());
    }

    public List<Attachment> findByNoteId(Long noteId) {
        requireNote(noteId);
        return attachmentRepository.findByNoteIdAndIsActiveTrue(noteId);
    }

    public AttachmentDto getAttachmentById(Long attachmentId) {
        Attachment attachment = requireAttachment(attachmentId);
        return convertToDto(attachment);
    }

    public boolean deleteAttachment(Long attachmentId, String deletedBy) {
        deletedBy = users.actor();
        try {
            Attachment attachment = requireAttachment(attachmentId);

            // Soft delete - mark as inactive
            attachment.setIsActive(false);
            attachmentRepository.save(attachment);

            log.info("Attachment soft deleted: {} by {}", LogSanitizer.sanitizeId(attachmentId), LogSanitizer.sanitize(deletedBy));
            return true;

        } catch (Exception e) {
            if (e instanceof org.springframework.web.server.ResponseStatusException) throw (org.springframework.web.server.ResponseStatusException) e;
            log.error("Error deleting attachment {}: {}", LogSanitizer.sanitizeId(attachmentId), LogSanitizer.sanitizeMessage(e.getMessage()), e);
            return false;
        }
    }

    public boolean hardDeleteAttachment(Long attachmentId, String deletedBy) {
        deletedBy = users.actor();
        try {
            Attachment attachment = requireAttachment(attachmentId);

            if (AttachmentStore.CONTAINER.equals(attachment.getContainerName())) {
                store.delete(attachment.getNote().getId(), attachment.getBlobName());
            } else {
                log.warn("Attachment {} was kept in external storage; only its record is deleted", LogSanitizer.sanitizeId(attachmentId));
            }

            // Delete from database
            attachmentRepository.delete(attachment);

            log.info("Attachment hard deleted: {} by {}", LogSanitizer.sanitizeId(attachmentId), LogSanitizer.sanitize(deletedBy));
            return true;

        } catch (Exception e) {
            if (e instanceof org.springframework.web.server.ResponseStatusException) throw (org.springframework.web.server.ResponseStatusException) e;
            log.error("Error hard deleting attachment {}: {}", LogSanitizer.sanitizeId(attachmentId), LogSanitizer.sanitizeMessage(e.getMessage()), e);
            return false;
        }
    }

    public String getDownloadUrl(Long attachmentId) {
        Attachment attachment = requireAttachment(attachmentId);

        if (!Boolean.TRUE.equals(attachment.getIsActive())) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Attachment not found");
        if (!AttachmentStore.CONTAINER.equals(attachment.getContainerName())) {
            // Written to Azure Blob Storage by an older version; see docs/features/integrations.md.
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.GONE, "Attachment is in external storage that is no longer supported");
        }
        return AttachmentStore.url(attachment.getNote().getId(), attachment.getBlobName());
    }

    private void validateFile(MultipartFile file) {
        if (file.isEmpty()) {
            throw new IllegalArgumentException("File is empty");
        }

        if (file.getSize() > maxFileSize) {
            throw new IllegalArgumentException("File size exceeds maximum allowed size of " + maxFileSize + " bytes");
        }

        String contentType = file.getContentType();
        if (contentType == null || !isAllowedContentType(contentType)) {
            throw new IllegalArgumentException("File type not allowed: " + contentType);
        }
    }

    private boolean isAllowedContentType(String contentType) {
        if (allowedContentTypes == null || allowedContentTypes.isEmpty()) {
            return true; // Allow all if not configured
        }
        
        String[] allowed = allowedContentTypes.split(",");
        for (String type : allowed) {
            if (contentType.split(";", 2)[0].trim().equalsIgnoreCase(type.trim())) {
                return true;
            }
        }
        return false;
    }

    private AttachmentDto convertToDto(Attachment attachment) {
        return AttachmentDto.builder()
                .id(attachment.getId())
                .originalFilename(attachment.getOriginalFilename())
                .contentType(attachment.getContentType())
                .fileSize(attachment.getFileSize())
                .blobUrl(attachment.getBlobUrl())
                .cdnUrl(attachment.getCdnUrl())
                .uploadedAt(attachment.getUploadedAt())
                .uploadedBy(attachment.getUploadedBy())
                .noteId(attachment.getNote().getId())
                .isActive(attachment.getIsActive())
                .build();
    }
}
