# ML Kit discovers these components by name and calls their constructors through reflection.
-keep,allowoptimization class com.google.mlkit.** implements com.google.firebase.components.ComponentRegistrar {
    public <init>();
}
