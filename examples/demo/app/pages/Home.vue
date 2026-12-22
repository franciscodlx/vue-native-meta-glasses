<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { createStyleSheet } from '@thelacanians/vue-native-runtime';
import {
  MetaGlasses,
  MetaGlassesError,
  type GlassesFrame,
  type GlassesPhoto,
  type GlassesStatus,
} from '@franciscodlxdev/vue-native-meta-glasses';

const status = shallowRef<GlassesStatus | null>(null);
const error = ref<string | null>(null);
const busy = ref<string | null>(null);
const photo = shallowRef<GlassesPhoto | null>(null);
const log = ref<Array<{ text: string; ok: boolean }>>([]);
const frame = shallowRef<GlassesFrame | null>(null);
const previewing = ref(false);
const liveFps = ref(0);
let frameTimes: number[] = [];

const enabled = computed(() => !busy.value && MetaGlasses.supported);
const rows = computed(() => {
  const s = status.value;
  if (!s) return [];
  return [
    ['Registro', s.registration],
    ['Lentes', `${s.devices} vinculados · ${s.activeDevice ? 'listos' : 'no listos'}`],
    ['Permiso cámara', s.cameraPermission],
    ['Sesión', s.session],
    ['Cámara', s.camera],
    ['Actualización', s.updateRequired],
  ];
});

const describe = (e: unknown) =>
  e instanceof MetaGlassesError ? `${e.code}: ${e.message}` : String(e);

const write = (text: string, ok = true) => {
  const now = new Date();
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  log.value = [{ text: `${time} ${text}`, ok }, ...log.value].slice(0, 30);
};

async function act(label: string, fn: () => Promise<string | void>) {
  if (busy.value) return;
  busy.value = label;
  try {
    write(`${label}: ${(await fn()) ?? 'OK'}`);
  } catch (e) {
    write(`${label} → ERROR ${describe(e)}`, false);
  } finally {
    busy.value = null;
  }
}

const register = () => act('Registro', () => MetaGlasses.register());
const permission = () =>
  act('Permiso', async () =>
    (await MetaGlasses.requestCameraPermission()) ? 'granted' : 'denied'
  );
const takePhoto = () =>
  act('Tomar foto', async () => {
    const p = await MetaGlasses.capturePhoto({ maxSide: 1024 });
    photo.value = p;
    return `${p.width}×${p.height}, ${Math.round(p.bytes / 1024)} KB, ${p.latencyMs} ms (intento ${p.attempts})`;
  });
const benchmark = () =>
  act('5 fotos', async () => {
    const latencies: number[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await MetaGlasses.capturePhoto({ maxSide: 512 });
      latencies.push(p.latencyMs);
      photo.value = p;
    }
    const sorted = [...latencies].sort((a, b) => a - b);
    const avg = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
    return `prom ${avg} ms · p95 ${sorted[sorted.length - 1]} ms · [${latencies.join(', ')}]`;
  });
const audio = () =>
  act('Ruta de audio', async () => {
    const r = await MetaGlasses.getAudioRoute();
    return r
      ? `${r.output} (${r.outputName || '—'}) · bluetooth: ${r.bluetooth}`
      : 'no disponible';
  });
const togglePreview = () =>
  previewing.value
    ? act('Vista en vivo', async () => {
        await MetaGlasses.stopPreview();
        previewing.value = false;
        return 'detenida';
      })
    : act('Vista en vivo', async () => {
        await MetaGlasses.startPreview({ fps: 8 });
        previewing.value = true;
        return '8 fps pedidos';
      });
// stopCamera and disconnect end the preview natively too.
const stopCamera = () =>
  act('Cerrar cámara', async () => {
    await MetaGlasses.stopCamera();
    previewing.value = false;
  });
const disconnect = () =>
  act('Desconectar', async () => {
    await MetaGlasses.disconnect();
    previewing.value = false;
  });
const unregister = () => act('Quitar autorización', () => MetaGlasses.unregister());
const toggleMock = () =>
  act('Lentes simulados', () =>
    status.value?.mock ? MetaGlasses.disableMock() : MetaGlasses.enableMock()
  );

let unsubscribe: (() => void) | null = null;
let stopFrames: (() => void) | null = null;

onMounted(() => {
  unsubscribe = MetaGlasses.addStatusListener((s) => (status.value = s));
  // Live preview: every frame replaces the previous one; the measured fps is what really arrives.
  stopFrames = MetaGlasses.addFrameListener((f) => {
    const now = Date.now();
    frameTimes = [...frameTimes, now].filter((t) => now - t < 2000);
    liveFps.value = frameTimes.length / 2;
    frame.value = f;
  });
  MetaGlasses.configure().then(
    (s) => (status.value = s),
    (e: unknown) => (error.value = describe(e))
  );
});

onUnmounted(() => {
  unsubscribe?.();
  stopFrames?.();
});

const buttons = computed(() => [
  { section: '1 · Autorizar' },
  { label: 'Conectar con Meta AI', run: register },
  { label: 'Permiso de cámara', run: permission },
  { section: '2 · Usar' },
  { label: 'Tomar foto', run: takePhoto, primary: true },
  { label: 'Medir 5 fotos', run: benchmark },
  { label: 'Ruta de audio', run: audio },
  { label: previewing.value ? 'Detener vista en vivo' : 'Vista en vivo', run: togglePreview, preview: true },
  { section: '3 · Cerrar' },
  { label: 'Cerrar cámara', run: stopCamera },
  { label: 'Desconectar', run: disconnect },
  { label: 'Quitar autorización', run: unregister },
  { section: 'Sin lentes (solo debug)' },
  {
    label: status.value?.mock ? 'Apagar lentes simulados' : 'Usar lentes simulados',
    run: toggleMock,
  },
]);

const styles = createStyleSheet({
  // Android (vue-native 0.23.3) sizes the page to its widest child otherwise.
  page: { width: '100%', padding: 16, paddingBottom: 48 },
  title: { fontSize: 20, fontWeight: 'bold', marginBottom: 12, color: '#1f2328' },
  card: { alignSelf: 'stretch', backgroundColor: '#f6f8fa', borderRadius: 10, padding: 12, marginBottom: 8 },
  badge: { color: '#ffffff', fontWeight: 'bold', fontSize: 13, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6, alignSelf: 'flex-start', marginBottom: 8 },
  row: { alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  key: { fontSize: 14, color: '#57606a', marginRight: 12 },
  value: { fontSize: 14, fontWeight: 'bold', color: '#1f2328' },
  note: { fontSize: 13, color: '#57606a', marginTop: 6 },
  busy: { fontSize: 14, color: '#0969da', marginVertical: 6 },
  section: { fontSize: 16, fontWeight: 'bold', marginTop: 16, marginBottom: 4, color: '#1f2328' },
  button: { alignSelf: 'stretch', borderRadius: 8, marginVertical: 4, paddingVertical: 12, alignItems: 'center', backgroundColor: '#24292f' },
  primary: { backgroundColor: '#0969da' },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#ffffff', fontSize: 15 },
  photo: { alignSelf: 'stretch', height: 260, marginTop: 16, backgroundColor: '#000000' },
  bad: { color: '#b00020', fontWeight: 'bold', marginBottom: 8 },
  mono: { fontFamily: 'monospace', fontSize: 12, color: '#1f2328', marginBottom: 2 },
  monoBad: { fontFamily: 'monospace', fontSize: 12, color: '#b00020', marginBottom: 2 },
});
</script>

<template>
  <VScrollView :style="{ flex: 1 }">
    <VView :style="styles.page">
      <VText :style="styles.title">vue-native-meta-glasses</VText>
      <VText v-if="!MetaGlasses.supported" :style="styles.bad">Solo funciona en iOS y Android.</VText>
      <VText v-if="error" :style="styles.bad">{{ error }}</VText>

      <VView v-if="status" :style="styles.card" accessibilityLabel="status">
        <VText
          :style="[styles.badge, { backgroundColor: status.ready ? '#1a7f37' : '#9a6700' }]"
          >{{ (status.ready ? 'LISTO' : 'FALTA ALGO') + (status.mock ? ' · SIMULADOS' : '') }}</VText
        >
        <VView v-for="row in rows" :key="row[0]" :style="styles.row">
          <VText :style="styles.key">{{ row[0] }}</VText>
          <VText :style="styles.value">{{ row[1] }}</VText>
        </VView>
        <VText :style="styles.note">{{ status.detail }}</VText>
      </VView>
      <VActivityIndicator v-else :animating="true" />
      <VText v-if="busy" :style="styles.busy">{{ busy }}…</VText>

      <template v-for="(item, i) in buttons" :key="i">
        <VText v-if="'section' in item" :style="styles.section">{{ item.section }}</VText>
        <VButton
          v-else
          :style="[styles.button, item.primary ? styles.primary : {}, enabled ? {} : styles.disabled]"
          :disabled="!enabled"
          :accessibilityLabel="item.label"
          :onPress="item.run"
        >
          <VText :style="styles.buttonText">{{ item.label }}</VText>
        </VButton>
        <template v-if="'preview' in item && previewing && frame">
          <VImage :source="{ uri: frame.uri }" resizeMode="contain" :style="styles.photo" />
          <VText :style="styles.note">{{ frame.width }}×{{ frame.height }} · {{ liveFps.toFixed(1) }} fps · #{{ frame.seq }}</VText>
        </template>
      </template>

      <template v-if="photo">
        <VImage :source="{ uri: photo.uri }" resizeMode="contain" :style="styles.photo" />
        <VText :style="styles.note"
          >{{ photo.width }}×{{ photo.height }} (original {{ photo.originalWidth }}×{{ photo.originalHeight }}) · {{ photo.latencyMs }} ms</VText
        >
      </template>

      <VText :style="styles.section">Registro</VText>
      <VText v-for="(entry, i) in log" :key="i" :style="entry.ok ? styles.mono : styles.monoBad">{{ entry.text }}</VText>
    </VView>
  </VScrollView>
</template>
