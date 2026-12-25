package com.modulo.steps;

import com.modulo.note.Note;
import com.modulo.integrations.noesis.NoesisBriefService;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;

/**
 * Steps backed by deterministic digest anchoring ({@code action.note.anchor})
 * and external services ({@code action.noesis.brief}).
 */
final class ServiceSteps {

    private final ModuloSteps.Services deps;

    ServiceSteps(ModuloSteps.Services deps) {
        this.deps = deps;
    }

    Map<String, Object> anchorNote(Map<String, Object> inputs) {
        Map<String, Object> outputs = new HashMap<>();
        Note note = (Note) inputs.get("note");
        String txHash = "";
        if (note != null) {
            String title = note.getTitle() != null ? note.getTitle() : "Untitled";
            String content = note.getContent() != null ? note.getContent() : "";
            try {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                byte[] digest = md.digest((title + "\n" + content).getBytes(StandardCharsets.UTF_8));
                txHash = "0x" + HexFormat.of().formatHex(digest);
            } catch (NoSuchAlgorithmException e) {
                throw new IllegalStateException("SHA256_UNAVAILABLE", e);
            }
        }
        outputs.put("txHash", txHash);
        return outputs;
    }

    /**
     * Daily knowledge brief from a Noesis instance (news, economics, tech, web3,
     * research publications). Degrades to status "unavailable" with empty content
     * when Noesis is unreachable and never blocks the flow.
     */
    Map<String, Object> noesisBrief(Map<String, Object> inputs) {
        Map<String, Object> outputs = new HashMap<>();
        String briefDomains = String.valueOf(inputs.getOrDefault("domains", "")).trim();
        String briefSince = String.valueOf(inputs.getOrDefault("since", "")).trim();
        NoesisBriefService.Brief brief = deps.noesisBriefService().fetchBrief(
            briefDomains.isEmpty() ? null : briefDomains,
            briefSince.isEmpty() ? null : briefSince);
        outputs.put("title", brief.title());
        outputs.put("markdown", brief.markdown());
        outputs.put("status", brief.status());
        outputs.put("itemCount", String.valueOf(brief.itemCount()));
        return outputs;
    }
}
