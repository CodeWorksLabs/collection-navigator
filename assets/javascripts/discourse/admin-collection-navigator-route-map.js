export default {
  resource: "admin.adminPlugins.show",
  path: "/plugins",
  map() {
    this.route("collection-navigator", { path: "/collections" });
  },
};
