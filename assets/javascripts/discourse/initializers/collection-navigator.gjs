import { apiInitializer } from "discourse/lib/api";
import CollectionNavigatorSidebar from "../components/collection-navigator-sidebar";

export default apiInitializer((api) => {
  api.setAdminPluginIcon?.("collection-navigator", "far-compass");
  const navigator = api.container.lookup("service:collection-navigator");
  api.renderInOutlet("before-sidebar-sections", CollectionNavigatorSidebar);
  api.onPageChange((url) => navigator.refresh(url));
  api.addAdminPluginConfigurationNav("collection-navigator", [
    {
      label: "collection_navigator.admin_title",
      route: "adminPlugins.show.collection-navigator",
    },
  ]);
});
