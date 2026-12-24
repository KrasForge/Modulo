package com.modulo.plugin.api;

/**
 * Plugin runtime environments
 */
public enum PluginRuntime {
    /**
     * JAR plugins, each in a sandboxed process of its own (never in the backend's JVM)
     */
    JAR,
    
    /**
     * gRPC-based microservice plugins
     */
    GRPC,
    
    /**
     * REST API-based plugins
     */
    REST,
    
    /**
     * Message queue-based plugins
     */
    MESSAGE_QUEUE,

    /**
     * Blueprint graph programs stored in plugin_registry and executed by the blueprint interpreter.
     */
    BLUEPRINT
}
