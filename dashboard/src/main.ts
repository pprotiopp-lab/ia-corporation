import { createApp } from "vue";
import { createPinia } from "pinia";
import { router } from "./router";
import App from "./App.vue";
import "./styles/globals.css";
import { initAuth } from "./lib/auth";

// Take the token from the URL fragment before anything calls the registry.
initAuth();

const app = createApp(App);

app.use(createPinia());
app.use(router);

app.mount("#app");
