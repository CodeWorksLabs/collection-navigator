# frozen_string_literal: true
module ::CollectionNavigator
  class Engine < ::Rails::Engine
    engine_name PLUGIN_NAME
    isolate_namespace CollectionNavigator
  end
end
