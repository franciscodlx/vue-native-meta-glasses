# Vue Native
-keep class com.vuenative.** { *; }

# J2V8
-keep class com.eclipsesource.v8.** { *; }

# vue-native-meta-glasses:start
# MockDeviceKit (simulated glasses) is debug-only: release builds leave it out on purpose.
-dontwarn com.meta.wearable.dat.mockdevice.**
# vue-native-meta-glasses:end
