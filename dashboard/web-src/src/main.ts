import { createApp } from "vue";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./style.css";
import App from "./App.vue";
import { router } from "./lib/ui"
import { startEdgeFix } from "./lib/edgeFix";

const app = createApp(App).use(router)
// Mount when the router has read the URL. Before that every page looks like the
// Queue, and the Queue writes its card to the URL.
void router.isReady().then(() => app.mount("#app"))
startEdgeFix();
