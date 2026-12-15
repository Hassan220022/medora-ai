# SDK58 R8-by-default (release): WorkManager/Room startup crash guard
# (expo/expo#52173). InitializationProvider runs before MainActivity.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
-keep class androidx.work.impl.** { *; }
