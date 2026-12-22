import { defineConfig } from '@thelacanians/vue-native-cli'

export default defineConfig({
  name: 'demo',
  bundleId: 'dev.franciscodlx.metaglasses.vndemo',
  version: '1.0.0',
  ios: {
    // Meta Wearables DAT needs iOS 17.2 (`vue-native-meta-glasses setup` sets it).
    deploymentTarget: '17.2',
  },
  android: {
    // Meta Wearables DAT needs Android 12 (API 31).
    minSdk: 31,
    targetSdk: 35,
  },
  macos: {
    deploymentTarget: '15.0',
  },
})
