import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  parseArgs,
  patchActivity,
  patchAppGradle,
  patchCoreGradle,
  patchCoreLint,
  patchCorePackage,
  patchInfoPlist,
  patchManifest,
  patchProguard,
  patchProjectYml,
  patchRootGradle,
  patchSceneDelegate,
  patchVersionCatalog,
} from '../setup.mjs';

const twice = (fn, input) => {
  const once = fn(input);
  expect(fn(once)).toBe(once);
  return once;
};

const PACKAGE = `let package = Package(
    name: "VueNativeCore",
    platforms: [.iOS(.v16)],
    dependencies: [
        .package(url: "https://github.com/layoutBox/FlexLayout.git", from: "2.0.0"),
    ],
    targets: [
        .target(
            name: "VueNativeCore",
            dependencies: [
                .product(name: "FlexLayout", package: "FlexLayout"),
            ],
            path: "Sources/VueNativeCore"
        ),
    ]
)`;

const PLIST = `<plist version="1.0">
<dict>
  <key>NSBluetoothAlwaysUsageDescription</key><string>Mine.</string>
</dict>
</plist>`;

const SCENE = `class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        let window = UIWindow(windowScene: windowScene)
        self.window = window
    }
}`;

const options = { scheme: 'myapp', metaAppId: '', clientToken: '' };

describe('parseArgs', () => {
  it('requires a valid scheme', () => {
    expect(() => parseArgs(['setup'])).toThrow(/--scheme/);
    expect(() => parseArgs(['setup', '--scheme', 'https'])).toThrow(/not a valid scheme/);
    expect(parseArgs(['setup', '--scheme', 'myapp', '--meta-app-id', '123'])).toMatchObject({
      scheme: 'myapp',
      metaAppId: '123',
    });
  });
});

describe('iOS', () => {
  it('adds DAT 1.1.0 exactly to VueNativeCore and raises its platform to iOS 17', () => {
    const out = twice(patchCorePackage, PACKAGE);
    expect(out).toContain('.package(url: "https://github.com/meta/meta-wearables-dat-ios.git", exact: "1.1.0")');
    expect(out).toContain('.product(name: "MWDATCamera", package: "meta-wearables-dat-ios")');
    expect(out).toContain('.iOS(.v17)');
    // The products go into the target, not the package dependencies.
    expect(out.indexOf('MWDATCore')).toBeGreaterThan(out.indexOf('.target('));
  });

  it('sets the deployment target and the entitlements in project.yml', () => {
    const yml = `options:\n  deploymentTarget:\n    iOS: "16.0"\ntargets:\n  demo:\n    settings:\n      base:\n        INFOPLIST_FILE: Sources/Info.plist\n`;
    const out = twice(patchProjectYml, yml);
    expect(out).toContain('iOS: "17.2"');
    expect(out).toContain('        CODE_SIGN_ENTITLEMENTS: Sources/MetaGlasses.entitlements\n');
  });

  it('adds Meta keys to Info.plist without repeating the ones the app has', () => {
    const out = twice((p) => patchInfoPlist(p, options), PLIST);
    expect(out).toContain('<string>myapp://</string>');
    expect(out).toContain('<key>NSLocalNetworkUsageDescription</key>');
    expect(out.match(/NSBluetoothAlwaysUsageDescription/g)).toHaveLength(1);
    expect(() => patchInfoPlist(PLIST.replace('<dict>', '<dict><key>CFBundleURLTypes</key>'), options)).toThrow(
      /CFBundleURLTypes/
    );
  });

  it('posts Meta AI callback URLs from the SceneDelegate, warm and cold', () => {
    const out = twice(patchSceneDelegate, SCENE);
    expect(out).toContain('openURLContexts URLContexts');
    expect(out).toContain('VueNativeMetaGlassesOpenURL');
    expect(out).toContain('connectionOptions.urlContexts.first?.url');
  });
});

describe('Android', () => {
  it('adds DAT to VueNativeCore with MockDeviceKit compileOnly', () => {
    const out = twice(patchCoreGradle, 'android {}\n\ndependencies {\n    implementation("a:b:1")\n}\n');
    expect(out).toContain('implementation("com.meta.wearable:mwdat-core:1.1.1")');
    expect(out).toContain('compileOnly("com.meta.wearable:mwdat-mockdevice:1.1.1")');
    expect(out).not.toContain('activity-ktx');
  });

  it('raises minSdk, Kotlin and fixes onNewIntent only when needed', () => {
    expect(patchVersionCatalog('minSdk = "21"\n')).toBe('minSdk = "31"\n');
    expect(patchVersionCatalog('minSdk = "33"\n')).toBe('minSdk = "33"\n');
    expect(patchRootGradle('id("org.jetbrains.kotlin.android") version "2.0.21" apply false')).toContain('"2.2.20"');
    expect(patchRootGradle('id("org.jetbrains.kotlin.android") version "2.3.0" apply false')).toContain('"2.3.0"');
    expect(compareVersions('2.2.20', '2.2.3')).toBeGreaterThan(0);
    expect(patchActivity('override fun onNewIntent(intent: Intent?) {')).toBe('override fun onNewIntent(intent: Intent) {');
    expect(patchCoreLint('checkReleaseBuilds = true')).toContain('checkReleaseBuilds = false');
  });

  it('sets the app minSdk, mock dependency and release lint', () => {
    const out = twice(patchAppGradle, 'android {\n    defaultConfig {\n        minSdk = 21\n    }\n}\n\ndependencies {\n}\n');
    expect(out).toContain('minSdk = 31');
    expect(out).toContain('debugImplementation("com.meta.wearable:mwdat-mockdevice:1.1.1")');
    expect(out).toContain('lint { checkReleaseBuilds = false }');
  });

  it('adds meta-data and missing permissions to the manifest', () => {
    const xml = `<manifest>\n    <uses-permission android:name="android.permission.INTERNET" />\n\n    <application>\n    </application>\n</manifest>`;
    const out = twice((x) => patchManifest(x, options), xml);
    expect(out).toContain('android:name="com.meta.wearable.mwdat.APPLICATION_ID" android:value="0"');
    expect(out).toContain('android.permission.BLUETOOTH_CONNECT');
    expect(out.match(/android.permission.INTERNET/g)).toHaveLength(1);
  });

  it('keeps release builds without MockDeviceKit', () => {
    const out = twice(patchProguard, '-keep class a.** { *; }\n');
    expect(out).toContain('-dontwarn com.meta.wearable.dat.mockdevice.**');
  });
});
