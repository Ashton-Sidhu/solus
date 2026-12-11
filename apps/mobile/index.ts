import "./src/features/development/render-counter-entry";
import "./src/features/development/behavior-probe-entry";
import "./src/i18n/intl-polyfills";
import "@solus-mobile/platform/polyfills";
import "./src/features/observability/observe";
import { registerRootComponent } from "expo";
import "react-native-gesture-handler";
import { featureFlags } from "react-native-screens";

import App from "./src/App";

featureFlags.experiment.synchronousScreenUpdatesEnabled = true;

registerRootComponent(App);
