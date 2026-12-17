# frozen_string_literal: true
module CollectionNavigator
  class Collection < ::ActiveRecord::Base
    self.table_name = "collection_navigator_collections"
  end
end
