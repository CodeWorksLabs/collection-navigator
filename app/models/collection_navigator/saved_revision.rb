# frozen_string_literal: true
module CollectionNavigator
  class SavedRevision < ::ActiveRecord::Base
    self.table_name = "collection_navigator_versions"
  end
end
