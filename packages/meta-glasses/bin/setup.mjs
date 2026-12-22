#!/usr/bin/env node
// Adds the native half of @franciscodlxdev/vue-native-meta-glasses to a Vue Native app
// (vue-native.dev):
//
//   npx vue-native-meta-glasses setup --scheme myapp [--meta-app-id … --client-token …]
//
// vue-native compiles the module generated from app/native/MetaGlasses.vue inside
// VueNativeCore, the framework copied into the app's native/ folder, so the Meta Wearables
// Device Access Toolkit has to be a dependency of VueNativeCore itself:
//
// 1. Copies native/MetaGlasses.vue to app/native/ (the codegen only reads the app's files).
// 2. iOS: DAT 1.1.0 (exact: 1.2.0 makes the glasses reject every session) in
//    native/ios/VueNativeCore/Package.swift, iOS 17 in the native packages and 17.2 in
//    ios/project.yml, Meta's keys in Info.plist, the Wi-Fi entitlements, and the
//    SceneDelegate lines that hand Meta AI's callback URL to the module.
// 3. Android: DAT 1.1.1 in VueNativeCore (MockDeviceKit compileOnly there, debug-only in the
//    app), minSdk 31, Kotlin 2.2.20 (the SDK is built with Kotlin 2), Meta's meta-data and
//    Bluetooth permissions in the manifest, and the sample media of the simulated glasses.
//
// Every block goes between markers, so running it again updates it instead of duplicating it.
// Run it again after `vue-native` re-copies native/ (an upgrade of @thelacanians/vue-native-cli).
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DAT_IOS_VERSION = '1.1.0';
export const DAT_ANDROID_VERSION = '1.1.1';
export const KOTLIN_VERSION = '2.2.20';
export const IOS_DEPLOYMENT_TARGET = '17.2';
export const ANDROID_MIN_SDK = 31;
const DAT_IOS_URL = 'https://github.com/meta/meta-wearables-dat-ios.git';
const MODULE_FILE = 'MetaGlasses.vue';
const ENTITLEMENTS_FILE = 'MetaGlasses.entitlements';
const MARK = 'vue-native-meta-glasses';

const DEFAULT_BLUETOOTH = 'Se usa Bluetooth para conectar con tus lentes Meta.';
const DEFAULT_LOCAL_NETWORK =
  'Permite que tu teléfono encuentre tus lentes por Wi-Fi y reciba su cámara.';

function usage(code = 0) {
  console.log(`Usage: npx vue-native-meta-glasses setup --scheme <scheme> [options]

  --scheme         URL scheme Meta AI returns to on iOS, e.g. "myapp" (required).
  --meta-app-id    Your app's ID from the Wearables Developer Center. Leave it out in
                   Developer Mode (empty on iOS, "0" on Android, as Meta's docs say).
  --client-token   Your app's client token (same rule).
  --root           App directory (default: current directory).`);
  process.exit(code);
}

export function parseArgs(argv) {
  const options = {
    command: argv[0],
    scheme: '',
    metaAppId: '',
    clientToken: '',
    root: process.cwd(),
  };
  const flags = {
    '--scheme': 'scheme',
    '--meta-app-id': 'metaAppId',
    '--client-token': 'clientToken',
    '--root': 'root',
  };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.command = 'help';
    } else if (flags[arg] && argv[i + 1] !== undefined) {
      options[flags[arg]] = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (options.command === 'setup') {
    if (!options.scheme) throw new Error('Pass --scheme: the URL scheme Meta AI returns to.');
    if (!/^[a-z][a-z0-9+.-]*$/.test(options.scheme) || /^https?$/.test(options.scheme)) {
      throw new Error(
        `"${options.scheme}" is not a valid scheme: lowercase letters, digits, "+", "-", "." (not http).`
      );
    }
  }
  return options;
}

const escapeXml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replaces the text between `start` and `end`, or inserts `block` with `insert`. */
export function upsert(text, start, end, block, insert) {
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (from !== -1 && to > from) {
    return text.slice(0, from) + block + text.slice(to + end.length);
  }
  return insert(text, block);
}

function insertBefore(anchor, indent = '') {
  return (text, block) => {
    const at = text.lastIndexOf(anchor);
    if (at === -1) throw new Error(`no ${anchor} found`);
    return `${text.slice(0, at)}${indent}${block}\n${text.slice(at)}`;
  };
}

// ---------- iOS ----------

/** native/ios/VueNativeCore/Package.swift: DAT as an exact dependency of the core target. */
export function patchCorePackage(swift) {
  const startDep = `// ${MARK}:dependency:start`;
  const endDep = `// ${MARK}:dependency:end`;
  const startProd = `// ${MARK}:products:start`;
  const endProd = `// ${MARK}:products:end`;
  let out = setIosPlatform(swift);
  out = upsert(
    out,
    startDep,
    endDep,
    `${startDep}
        // Exact: DAT 1.2.0 makes the glasses reject every session ("update the glasses app").
        .package(url: "${DAT_IOS_URL}", exact: "${DAT_IOS_VERSION}"),
        ${endDep}`,
    (text, block) => {
      const match = /dependencies:\s*\[\s*\n/.exec(text);
      if (!match) throw new Error('VueNativeCore/Package.swift has no dependencies: [');
      const at = match.index + match[0].length;
      return `${text.slice(0, at)}        ${block}\n${text.slice(at)}`;
    }
  );
  out = upsert(
    out,
    startProd,
    endProd,
    `${startProd}
                .product(name: "MWDATCore", package: "meta-wearables-dat-ios"),
                .product(name: "MWDATCamera", package: "meta-wearables-dat-ios"),
                .product(name: "MWDATMockDevice", package: "meta-wearables-dat-ios"),
                ${endProd}`,
    (text, block) => {
      const target = text.indexOf('.target(');
      const match = /dependencies:\s*\[\s*\n/.exec(text.slice(target));
      if (target === -1 || !match) {
        throw new Error('VueNativeCore/Package.swift has no .target( with dependencies: [');
      }
      const at = target + match.index + match[0].length;
      return `${text.slice(0, at)}                ${block}\n${text.slice(at)}`;
    }
  );
  return out;
}

/** DAT declares iOS 17: every package that depends on VueNativeCore has to as well. */
export function setIosPlatform(swift) {
  return swift.replace(/\.iOS\(\.v1[0-6]\)/g, '.iOS(.v17)');
}

/** ios/project.yml: 17.2 deployment target and the entitlements file. */
export function patchProjectYml(yml) {
  let out = yml.replace(
    /(deploymentTarget:\s*\n\s*iOS:\s*)["']?[\d.]+["']?/,
    `$1"${IOS_DEPLOYMENT_TARGET}"`
  );
  if (!out.includes(`CODE_SIGN_ENTITLEMENTS: Sources/${ENTITLEMENTS_FILE}`)) {
    const match = /(\n([ \t]*)settings:\s*\n([ \t]*)base:\s*\n)/.exec(out);
    if (!match) throw new Error('ios/project.yml has no settings: base: block in its target');
    const indent = `${match[3]}  `;
    out = out.replace(
      match[1],
      `${match[1]}${indent}# Wi-Fi entitlements Meta Wearables DAT needs (added by ${MARK} setup).\n${indent}CODE_SIGN_ENTITLEMENTS: Sources/${ENTITLEMENTS_FILE}\n`
    );
  }
  return out;
}

export const ENTITLEMENTS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <!-- Required by Meta Wearables DAT (needs an explicit App ID: build with -allowProvisioningUpdates). -->
  <key>com.apple.developer.networking.HotspotConfiguration</key>
  <true/>
  <key>com.apple.developer.networking.wifi-info</key>
  <true/>
</dict>
</plist>
`;

/** Keys of the Info.plist block; the ones the app already has are left alone. */
export function infoPlistBlock(plist, options) {
  const start = `<!-- ${MARK}:start -->`;
  const end = `<!-- ${MARK}:end -->`;
  const outside = (() => {
    const from = plist.indexOf(start);
    const to = plist.indexOf(end);
    return from !== -1 && to > from ? plist.slice(0, from) + plist.slice(to) : plist;
  })();
  const has = (key) => outside.includes(`<key>${key}</key>`);
  const lines = [start];
  if (has('CFBundleURLTypes')) {
    throw new Error(
      `Info.plist already declares CFBundleURLTypes: add the "${options.scheme}" scheme to it by hand and remove it from there, or remove the key and run setup again.`
    );
  }
  lines.push(
    '  <key>CFBundleURLTypes</key>',
    '  <array>',
    '    <dict>',
    '      <key>CFBundleURLSchemes</key>',
    `      <array><string>${escapeXml(options.scheme)}</string></array>`,
    '    </dict>',
    '  </array>',
    '  <!-- Meta AI returns here after registration and permission requests. Empty IDs: Developer Mode. -->',
    '  <key>MWDAT</key>',
    '  <dict>',
    '    <key>AppLinkURLScheme</key>',
    `    <string>${escapeXml(options.scheme)}://</string>`,
    '    <key>MetaAppID</key>',
    `    <string>${escapeXml(options.metaAppId)}</string>`,
    '    <key>ClientToken</key>',
    `    <string>${escapeXml(options.clientToken)}</string>`,
    '    <key>TeamID</key>',
    '    <string>$(DEVELOPMENT_TEAM)</string>',
    '  </dict>'
  );
  if (!has('NSBluetoothAlwaysUsageDescription')) {
    lines.push(
      '  <key>NSBluetoothAlwaysUsageDescription</key>',
      `  <string>${DEFAULT_BLUETOOTH}</string>`
    );
  }
  if (!has('NSBluetoothPeripheralUsageDescription')) {
    lines.push(
      '  <key>NSBluetoothPeripheralUsageDescription</key>',
      `  <string>${DEFAULT_BLUETOOTH}</string>`
    );
  }
  lines.push('  <!-- The glasses stream video over local Wi-Fi: without these iOS blocks it. -->');
  if (!has('NSLocalNetworkUsageDescription')) {
    lines.push(
      '  <key>NSLocalNetworkUsageDescription</key>',
      `  <string>${DEFAULT_LOCAL_NETWORK}</string>`
    );
  }
  if (!has('NSBonjourServices')) {
    lines.push('  <key>NSBonjourServices</key>', '  <array><string>_bonjour._tcp</string></array>');
  }
  if (!has('UIBackgroundModes')) {
    lines.push(
      '  <key>UIBackgroundModes</key>',
      '  <array><string>bluetooth-central</string><string>bluetooth-peripheral</string></array>'
    );
  }
  lines.push(`  ${end}`);
  return lines.join('\n');
}

export function patchInfoPlist(plist, options) {
  return upsert(
    plist,
    `<!-- ${MARK}:start -->`,
    `<!-- ${MARK}:end -->`,
    infoPlistBlock(plist, options),
    (text, block) => {
      const at = text.lastIndexOf('</dict>');
      if (at === -1) throw new Error('Info.plist has no </dict>');
      return `${text.slice(0, at)}  ${block}\n${text.slice(at)}`;
    }
  );
}

/** ios/Sources/SceneDelegate.swift: hands Meta AI's callback URL to the module. */
export function patchSceneDelegate(swift) {
  const start = `// ${MARK}:start`;
  const end = `// ${MARK}:end`;
  const block = `${start}
    // Meta AI returns through the app's URL scheme; the MetaGlasses module hands the URL to the
    // SDK. Cold start: posted after the root view controller exists, so the module is there.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        URLContexts.forEach { Self.postMetaGlassesUrl($0.url) }
    }

    static func postMetaGlassesUrl(_ url: URL) {
        NotificationCenter.default.post(
            name: Notification.Name("VueNativeMetaGlassesOpenURL"), object: nil, userInfo: ["url": url])
    }
    ${end}`;
  const coldStart = `// ${MARK}:cold-start`;
  let out = swift;
  if (/func scene\(\s*_ scene: UIScene,\s*openURLContexts/.test(out.replace(new RegExp(`${escapeRe(start)}[\\s\\S]*?${escapeRe(end)}`), ''))) {
    throw new Error(
      'SceneDelegate.swift already implements scene(_:openURLContexts:): post each URL with SceneDelegate.postMetaGlassesUrl (see the README) and remove that method, or call it from yours.'
    );
  }
  out = upsert(out, start, end, block, (text, b) => {
    const match = /class SceneDelegate[^{]*\{\s*\n/.exec(text);
    if (!match) throw new Error('SceneDelegate.swift has no class SceneDelegate');
    const at = match.index + match[0].length;
    return `${text.slice(0, at)}    ${b}\n\n${text.slice(at)}`;
  });
  if (!out.includes(coldStart)) {
    const match = /\n([ \t]*)self\.window = window\s*\n/.exec(out);
    if (!match) {
      throw new Error('SceneDelegate.swift: could not find `self.window = window` in scene(_:willConnectTo:options:)');
    }
    const indent = match[1];
    out = out.replace(
      match[0],
      `${match[0]}${indent}${coldStart}\n${indent}if let url = connectionOptions.urlContexts.first?.url {\n${indent}    DispatchQueue.main.async { Self.postMetaGlassesUrl(url) }\n${indent}}\n`
    );
  }
  return out;
}

// ---------- Android ----------

/** native/android/VueNativeCore/build.gradle.kts: DAT and what the module needs. */
export function patchCoreGradle(kts) {
  const start = `// ${MARK}:start`;
  const end = `// ${MARK}:end`;
  const block = `${start}
    // Meta Wearables DAT (Maven Central). MockDeviceKit: compileOnly here, debug-only in the app.
    implementation("com.meta.wearable:mwdat-core:${DAT_ANDROID_VERSION}")
    implementation("com.meta.wearable:mwdat-camera:${DAT_ANDROID_VERSION}")
    compileOnly("com.meta.wearable:mwdat-mockdevice:${DAT_ANDROID_VERSION}")
    implementation("androidx.exifinterface:exifinterface:1.4.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    ${end}`;
  return upsert(kts, start, end, block, (text, b) => {
    const match = /\ndependencies\s*\{\s*\n/.exec(text);
    if (!match) throw new Error('VueNativeCore/build.gradle.kts has no dependencies {');
    const at = match.index + match[0].length;
    return `${text.slice(0, at)}    ${b}\n${text.slice(at)}`;
  });
}

/**
 * VueNativeActivity.kt: DAT brings androidx.activity 1.10, where onNewIntent takes a non-null
 * Intent; vue-native 0.23 still overrides the nullable one and stops compiling.
 */
export function patchActivity(kotlin) {
  return kotlin.replace(
    /override fun onNewIntent\(intent: Intent\?\)/,
    'override fun onNewIntent(intent: Intent)'
  );
}

/**
 * VueNativeCore's lint on release builds: AGP 8.x lint crashes analysing Kotlin 2.2 code
 * ("KaCallableMemberCall, but interface was expected"), so it stops the release build.
 */
export function patchCoreLint(kts) {
  return kts.replace(
    /checkReleaseBuilds = true/,
    `checkReleaseBuilds = false // ${MARK}: AGP 8.x lint crashes on Kotlin 2.2`
  );
}

/** android/app/proguard-rules.pro: MockDeviceKit is not in release builds, on purpose. */
export function patchProguard(rules) {
  const start = `# ${MARK}:start`;
  const end = `# ${MARK}:end`;
  return upsert(
    rules,
    start,
    end,
    `${start}
# MockDeviceKit (simulated glasses) is debug-only: release builds leave it out on purpose.
-dontwarn com.meta.wearable.dat.mockdevice.**
${end}`,
    (text, block) => `${text.replace(/\n*$/, '\n')}\n${block}\n`
  );
}

/** native/android/gradle/libs.versions.toml: VueNativeCore's minSdk. */
export function patchVersionCatalog(toml) {
  return toml.replace(/^(minSdk\s*=\s*")(\d+)(")/m, (all, a, value, b) =>
    Number(value) < ANDROID_MIN_SDK ? `${a}${ANDROID_MIN_SDK}${b}` : all
  );
}

/** android/build.gradle.kts: the Kotlin plugin, raised to read the SDK's Kotlin 2 metadata. */
export function patchRootGradle(kts) {
  return kts.replace(
    /(id\("org\.jetbrains\.kotlin\.android"\)\s*version\s*")([\d.]+)(")/,
    (all, a, version, b) => (compareVersions(version, KOTLIN_VERSION) < 0 ? `${a}${KOTLIN_VERSION}${b}` : all)
  );
}

export function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** android/app/build.gradle.kts: minSdk 31 and MockDeviceKit in debug builds. */
export function patchAppGradle(kts) {
  let out = kts.replace(/(\bminSdk\s*=\s*)(\d+)/, (all, a, value) =>
    Number(value) < ANDROID_MIN_SDK ? `${a}${ANDROID_MIN_SDK}` : all
  );
  const lStart = `// ${MARK}:lint:start`;
  const lEnd = `// ${MARK}:lint:end`;
  out = upsert(
    out,
    lStart,
    lEnd,
    `${lStart}
    // The release lint also analyses VueNativeCore, and AGP 8.x lint crashes on Kotlin 2.2 code.
    lint { checkReleaseBuilds = false }
    ${lEnd}`,
    (text, b) => {
      const match = /(^|\n)android\s*\{\s*\n/.exec(text);
      if (!match) throw new Error('android/app/build.gradle.kts has no android {');
      const at = match.index + match[0].length;
      return `${text.slice(0, at)}    ${b}\n\n${text.slice(at)}`;
    }
  );
  const start = `// ${MARK}:start`;
  const end = `// ${MARK}:end`;
  out = upsert(
    out,
    start,
    end,
    `${start}
    // Simulated glasses (MockDeviceKit): debug builds only.
    debugImplementation("com.meta.wearable:mwdat-mockdevice:${DAT_ANDROID_VERSION}")
    ${end}`,
    (text, b) => {
      const match = /\ndependencies\s*\{\s*\n/.exec(text);
      if (!match) throw new Error('android/app/build.gradle.kts has no dependencies {');
      const at = match.index + match[0].length;
      return `${text.slice(0, at)}    ${b}\n${text.slice(at)}`;
    }
  );
  return out;
}

export function patchManifest(xml, options) {
  const start = `<!-- ${MARK}:start -->`;
  const end = `<!-- ${MARK}:end -->`;
  const pStart = `<!-- ${MARK}:permissions:start -->`;
  const pEnd = `<!-- ${MARK}:permissions:end -->`;
  // Developer Mode: Meta's docs use "0" on Android.
  const appId = escapeXml(options.metaAppId || '0');
  const token = escapeXml(options.clientToken || '0');
  let out = upsert(
    xml,
    start,
    end,
    `${start}
        <meta-data android:name="com.meta.wearable.mwdat.APPLICATION_ID" android:value="${appId}" />
        <meta-data android:name="com.meta.wearable.mwdat.CLIENT_TOKEN" android:value="${token}" />
        ${end}`,
    insertBefore('</application>', '    ')
  );
  const permissions = [
    'android.permission.BLUETOOTH',
    'android.permission.BLUETOOTH_CONNECT',
    'android.permission.INTERNET',
  ].filter((p) => !out.replace(new RegExp(`${escapeRe(pStart)}[\\s\\S]*?${escapeRe(pEnd)}`), '').includes(`"${p}"`));
  out = upsert(
    out,
    pStart,
    pEnd,
    [
      pStart,
      '    <!-- Meta Wearables DAT talks to the glasses through Meta AI over Bluetooth. -->',
      ...permissions.map((p) => `    <uses-permission android:name="${p}" />`),
      `    ${pEnd}`,
    ].join('\n'),
    (text, b) => {
      const at = text.indexOf('<application');
      if (at === -1) throw new Error('AndroidManifest.xml has no <application>');
      return `${text.slice(0, at)}${b}\n\n    ${text.slice(at)}`;
    }
  );
  return out;
}

// ---------- run ----------

function patchFile(path, fn, changed, root) {
  if (!existsSync(path)) return false;
  const text = readFileSync(path, 'utf8');
  const next = fn(text);
  if (next !== text) {
    writeFileSync(path, next);
    changed.push(relative(root, path));
  }
  return true;
}

export function setup(options) {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkgDir = join(here, '..');
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const root = options.root;
  const changed = [];
  const warnings = [];

  // 1. The native module, where the codegen can see it.
  const target = join(root, 'app', 'native', MODULE_FILE);
  mkdirSync(dirname(target), { recursive: true });
  const source = readFileSync(join(pkgDir, 'native', MODULE_FILE), 'utf8').replace(
    '__VERSION__',
    pkg.version
  );
  if (!existsSync(target) || readFileSync(target, 'utf8') !== source) {
    writeFileSync(target, source);
    changed.push(relative(root, target));
  }

  // 2. iOS.
  const nativeIos = join(root, 'native', 'ios');
  if (existsSync(join(root, 'ios'))) {
    if (!existsSync(join(nativeIos, 'VueNativeCore', 'Package.swift'))) {
      throw new Error('native/ios/VueNativeCore is missing: copy vue-native\'s native/ folder into the app first (vue-native create does).');
    }
    patchFile(join(nativeIos, 'VueNativeCore', 'Package.swift'), patchCorePackage, changed, root);
    for (const dir of readdirSync(nativeIos)) {
      if (dir === 'VueNativeCore') continue;
      patchFile(join(nativeIos, dir, 'Package.swift'), setIosPlatform, changed, root);
    }
    if (!patchFile(join(root, 'ios', 'project.yml'), patchProjectYml, changed, root)) {
      warnings.push(`ios/project.yml not found: set the deployment target to ${IOS_DEPLOYMENT_TARGET} and CODE_SIGN_ENTITLEMENTS to Sources/${ENTITLEMENTS_FILE} in your Xcode project.`);
    }
    const entitlements = join(root, 'ios', 'Sources', ENTITLEMENTS_FILE);
    if (!existsSync(entitlements) || readFileSync(entitlements, 'utf8') !== ENTITLEMENTS) {
      mkdirSync(dirname(entitlements), { recursive: true });
      writeFileSync(entitlements, ENTITLEMENTS);
      changed.push(relative(root, entitlements));
    }
    if (!patchFile(join(root, 'ios', 'Sources', 'Info.plist'), (t) => patchInfoPlist(t, options), changed, root)) {
      warnings.push('ios/Sources/Info.plist not found: add the MWDAT, URL scheme and local network keys by hand (see the README).');
    }
    if (!patchFile(join(root, 'ios', 'Sources', 'SceneDelegate.swift'), patchSceneDelegate, changed, root)) {
      warnings.push('ios/Sources/SceneDelegate.swift not found: post Meta AI\'s callback URL as the README shows.');
    }
    const config = join(root, 'vue-native.config.ts');
    if (existsSync(config) && !new RegExp(`deploymentTarget:\\s*['"]${escapeRe(IOS_DEPLOYMENT_TARGET)}['"]`).test(readFileSync(config, 'utf8'))) {
      patchFile(
        config,
        (t) => t.replace(/(ios:\s*\{[^}]*deploymentTarget:\s*)['"][\d.]+['"]/, `$1'${IOS_DEPLOYMENT_TARGET}'`),
        changed,
        root
      );
    }
  }

  // 3. Android.
  const nativeAndroid = join(root, 'native', 'android');
  if (existsSync(join(root, 'android'))) {
    if (!existsSync(join(nativeAndroid, 'VueNativeCore', 'build.gradle.kts'))) {
      throw new Error('native/android/VueNativeCore is missing: copy vue-native\'s native/ folder into the app first (vue-native create does).');
    }
    patchFile(
      join(nativeAndroid, 'VueNativeCore', 'build.gradle.kts'),
      (t) => patchCoreLint(patchCoreGradle(t)),
      changed,
      root
    );
    patchFile(join(root, 'android', 'app', 'proguard-rules.pro'), patchProguard, changed, root);
    patchFile(join(nativeAndroid, 'gradle', 'libs.versions.toml'), patchVersionCatalog, changed, root);
    patchFile(
      join(nativeAndroid, 'VueNativeCore', 'src', 'main', 'kotlin', 'com', 'vuenative', 'core', 'VueNativeActivity.kt'),
      patchActivity,
      changed,
      root
    );
    patchFile(join(root, 'android', 'build.gradle.kts'), patchRootGradle, changed, root);
    patchFile(join(root, 'android', 'app', 'build.gradle.kts'), patchAppGradle, changed, root);
    const manifest = join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
    if (!patchFile(manifest, (t) => patchManifest(t, options), changed, root)) {
      warnings.push('android/app/src/main/AndroidManifest.xml not found: add Meta\'s meta-data and the Bluetooth permissions by hand.');
    }
    // Sample photo and H.265 clip of the simulated glasses: debug assets only.
    const assets = join(root, 'android', 'app', 'src', 'debug', 'assets', MARK);
    mkdirSync(assets, { recursive: true });
    for (const name of ['mock-glasses.jpg', 'mock-glasses.mp4']) {
      const from = join(pkgDir, 'native', 'android', name);
      const to = join(assets, name);
      if (!existsSync(to) || !readFileSync(to).equals(readFileSync(from))) {
        copyFileSync(from, to);
        changed.push(relative(root, to));
      }
    }
  }
  return { changed, warnings };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    usage(1);
  }
  if (options.command !== 'setup') usage(options.command === 'help' ? 0 : 1);
  try {
    const { changed, warnings } = setup(options);
    console.log(
      changed.length
        ? `vue-native-meta-glasses: updated\n${changed.map((f) => `  ${f}`).join('\n')}`
        : 'vue-native-meta-glasses: everything was already up to date'
    );
    warnings.forEach((w) => console.warn(`warning: ${w}`));
    console.log('\nNext: rebuild the native app (vue-native run ios / android) so the codegen picks up the module.');
  } catch (error) {
    console.error(`vue-native-meta-glasses: ${error.message}`);
    process.exit(1);
  }
}

// npx runs it through a symlink in node_modules/.bin.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  main();
}
