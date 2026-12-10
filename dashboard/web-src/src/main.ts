import { createApp } from "vue";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./style.css";
import App from "./App.vue";
import { router } from "./lib/ui"
import { startEdgeFix } from "./lib/edgeFix";

createApp(App).use(router).mount("#app")
startEdgeFix();
