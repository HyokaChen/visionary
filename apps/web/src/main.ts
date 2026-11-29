import { createApp } from "vue";
import { createPinia } from "pinia";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
const HomePage = () => import("./pages/HomePage.vue");
const DocumentPage = () => import("./pages/DocumentPage.vue");
import "./styles.css";
import { menuDirective, toolbarDirective } from "./interaction/keyboard";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: HomePage },
    { path: "/d/:id", name: "document", component: DocumentPage, props: true },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

createApp(App)
  .use(createPinia())
  .use(router)
  .directive("toolbar", toolbarDirective)
  .directive("menu", menuDirective)
  .mount("#app");
