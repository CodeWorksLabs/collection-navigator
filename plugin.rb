# frozen_string_literal: true
# name: collection-navigator
# about: Curated, permission-aware navigation for substantial topic collections.
# version: 0.1.0-rc.1
# authors: CodeWorksLabs
# url: https://github.com/CodeWorksLabs/collection-navigator

enabled_site_setting :collection_navigator_enabled
register_asset "stylesheets/collection-navigator.scss"
register_svg_icon "far-compass"
add_admin_route "collection_navigator.title", "collection-navigator", use_new_show_route: true

module ::CollectionNavigator
  PLUGIN_NAME = "collection-navigator"
end

# Controllers may be eager loaded before Discourse's after_initialize callbacks.
require_relative "lib/collection_navigator/schema"
require_relative "lib/collection_navigator/store"
require_relative "lib/collection_navigator/working_draft_store"
require_relative "lib/collection_navigator/presenter"
require_relative "lib/collection_navigator/engine"
