import Route from "@ember/routing/route";
import { ajax } from "discourse/lib/ajax";

export default class CollectionNavigatorAdminRoute extends Route {
  model() {
    return ajax("/collection-navigator/admin/collections.json");
  }
}
