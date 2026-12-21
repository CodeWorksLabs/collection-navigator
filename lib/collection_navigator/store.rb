# frozen_string_literal: true
module CollectionNavigator
  class Store
    class Conflict < StandardError; end

    def self.write!(document:, actor:, id: nil, expected_revision: nil, new_identity: false, allow_missing_ids: [])
      document = Schema.validate!(document)
      document = Schema.reidentify(document) if new_identity
      Collection.transaction do
        record = id ? Collection.lock.find(id) : Collection.new(id: SecureRandom.uuid)
        if id && record.revision != expected_revision
          raise Conflict, "Another administrator saved this collection. Export your draft and reload before merging."
        end
        # Missing references from a previously saved document are diagnostic, not a
        # reason to prevent repairing other branches. New references must exist.
        old_ids = record.persisted? ? Schema.topic_ids(record.document) : []
        new_ids = Schema.topic_ids(document) - old_ids - allow_missing_ids
        existing = Topic.listable_topics.where(id: new_ids).pluck(:id)
        raise Schema::Invalid, "New topic references do not exist or are private messages" unless (new_ids - existing).empty?
        unless (document["category_ids"] - Category.where(id: document["category_ids"]).pluck(:id)).empty?
          raise Schema::Invalid, "Display category does not exist"
        end
        record.revision += 1 if record.persisted?
        record.document = document
        record.save!
        SavedRevision.create!(collection_id: record.id, revision: record.revision, document: document, user_id: actor.id)
        record
      end
    end
  end
end
