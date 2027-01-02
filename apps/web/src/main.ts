import { createApp } from "vue";
import { createPinia } from "pinia";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
const HomePage = () => import("./pages/HomePage.vue");
const DocumentPage = () => import("./pages/DocumentPage.vue");
import "./styles.css";
import { menuDirective, toolbarDirective } from "./interaction/keyboard";
import { syncViewport } from "./viewport";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: HomePage },
    { path: "/d/:id", name: "document", component: DocumentPage, props: true },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

syncViewport();
window.visualViewport?.addEventListener("resize", syncViewport);
window.visualViewport?.addEventListener("scroll", syncViewport);
window.addEventListener("resize", syncViewport);
window.addEventListener("orientationchange", syncViewport);

createApp(App)
  .use(createPinia())
  .use(router)
  .directive("toolbar", toolbarDirective)
  .directive("menu", menuDirective)
  .mount("#app");

if (
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).has("device-probe")
) {
  void import("./deviceProbe").then(({ mountDeviceProbe }) => mountDeviceProbe());
}
