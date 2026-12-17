# frozen_string_literal: true
class CreateCollectionNavigator < ActiveRecord::Migration[7.2]
  def change
    create_table :collection_navigator_collections, id: :string do |t|
      t.jsonb :document, null: false
      t.integer :revision, null: false, default: 1
      t.timestamps
    end
    create_table :collection_navigator_versions do |t|
      t.string :collection_id, null: false
      t.integer :revision, null: false
      t.jsonb :document, null: false
      t.integer :user_id
      t.timestamps
    end
    add_index :collection_navigator_versions, %i[collection_id revision], unique: true,
              name: "collection_navigator_version_identity"
    add_foreign_key :collection_navigator_versions, :collection_navigator_collections,
                   column: :collection_id
  end
end
