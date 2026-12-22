import { createBridge } from './bridge';
import { createMetaGlasses, type LinkingLike } from './glasses';
import { fromBridge } from './native';

// Meta AI's callback URL reaches the SDK natively (the app's SceneDelegate posts it to the
// module, see the README), so the JavaScript side has nothing to forward.
const noLinking: LinkingLike = {
  getInitialURL: async () => null,
  addEventListener: () => ({ remove: () => undefined }),
};

/** The Ray-Ban Meta glasses, through the Meta Wearables Device Access Toolkit. */
export const MetaGlasses = createMetaGlasses(
  fromBridge(createBridge()),
  noLinking
);

export {
  createMetaGlasses,
  type MetaGlasses as MetaGlassesApi,
} from './glasses';
export { fromBridge, type Bridge } from './native';
export { FRAME_EVENT, NATIVE_MODULE, STATUS_EVENT } from './bridge';
export { MetaGlassesError, type MetaGlassesErrorCode } from './errors';
export type * from './types';
