# frozen_string_literal: true

module CollectionNavigator
  # Private work in progress, never a Collection or SavedRevision. The existing
  # Discourse PluginStore supplies durable, site-local storage without new tables.
  class WorkingDraftStore
    NAMESPACE = "collection-navigator-working-drafts"
    MAX_DRAFTS = 20
    MAX_BYTES = Schema::MAX_BYTES + 262_144
    STATE_KEYS = %w[document itemEdit moveUndo moveMessage selected parent newLabel find topicQuery pickerCategoryIds pickerQuery pickerSelected]

    def self.key(actor, id)
      raise Schema::Invalid, "Invalid working draft identity" unless id.is_a?(String) && Schema::UUID.match?(id)
      "#{actor.id}/#{id.downcase}"
    end

    def self.active_rows(actor)
      # Filter in PostgreSQL, not Ruby: retained discard tombstones must never
      # be deserialized merely to list/count the owner's active drafts.
      PluginStoreRow.where(plugin_name: NAMESPACE).where("key LIKE ?", "#{actor.id}/%")
        .where("jsonb_typeof(value::jsonb -> 'payload') = 'object'")
    end

    def self.list(actor)
      active_rows(actor).limit(MAX_DRAFTS).map do |row|
        entry = PluginStore.cast_value(row.type_name, row.value)
        metadata(entry)
      end.sort_by { |entry| entry[:updated_at] }.reverse
    end

    def self.read(actor, id)
      entry = PluginStore.get(NAMESPACE, key(actor, id))
      raise Discourse::NotFound unless entry && entry["payload"]
      entry
    end

    def self.revision!(value)
      unless value.is_a?(Integer) && value.between?(0, 9_007_199_254_740_991)
        raise Schema::Invalid, "Invalid working draft revision"
      end
      value
    end

    def self.payload!(input)
      unless input.is_a?(Hash) && (input.keys - %w[format collection_id base_revision state]).empty? && input["format"] == 1
        raise Schema::Invalid, "Unsupported working draft format"
      end
      if input["collection_id"]
        unless input["collection_id"].is_a?(String) && Schema::UUID.match?(input["collection_id"])
          raise Schema::Invalid, "Invalid collection identity"
        end
        raise Discourse::NotFound unless Collection.exists?(id: input["collection_id"])
        revision!(input["base_revision"])
        raise Schema::Invalid, "A saved collection revision is required" unless input["base_revision"].positive?
      elsif !input["base_revision"].nil?
        raise Schema::Invalid, "A new collection has no saved revision"
      end
      state = input["state"]
      doc = state["document"] if state.is_a?(Hash)
      unless state.is_a?(Hash) && (state.keys - STATE_KEYS).empty? && doc.is_a?(Hash) &&
          (doc.keys - Schema::DOCUMENT_KEYS).empty? && doc["nodes"].is_a?(Array) && doc["nodes"].size <= Schema::MAX_NODES
        raise Schema::Invalid, "Invalid working draft state"
      end
      # Incomplete/invalid form values must remain recoverable. They are data,
      # not executable or publishable: normal Schema/Store validation still gates Save collection.
      encoded = JSON.generate(input)
      raise Schema::Invalid, "Working draft exceeds the navigation limit" if encoded.bytesize > MAX_BYTES
      JSON.parse(encoded)
    rescue JSON::GeneratorError, JSON::NestingError, EncodingError
      raise Schema::Invalid, "Invalid working draft encoding"
    end

    def self.write!(actor:, id:, expected_revision:, payload:)
      storage_key = key(actor, id)
      expected = revision!(expected_revision)
      payload = payload!(payload)
      User.transaction do
        # Serialize creation, replacement and deletion for this owner, including
        # first writes in different app workers. No user fields are changed.
        User.lock.find(actor.id)
        previous = PluginStore.get(NAMESPACE, storage_key)
        if (previous && !previous["payload"]) || (previous ? previous["revision"] : 0) != expected
          raise Store::Conflict, "This working draft changed in another tab or was discarded. Keep this tab open; do not overwrite the other draft."
        end
        if !previous && active_rows(actor).offset(MAX_DRAFTS - 1).exists?
          raise Schema::Invalid, "You have #{MAX_DRAFTS} working drafts. Discard an unwanted draft before saving another."
        end
        entry = { "id" => id.downcase, "revision" => expected + 1, "updated_at" => Time.now.utc.iso8601(6), "payload" => payload }
        unless PluginStore.set(NAMESPACE, storage_key, entry)
          raise Schema::Invalid, "The working draft could not be saved"
        end
        entry
      end
    end

    def self.discard!(actor:, id:, expected_revision:)
      storage_key = key(actor, id)
      expected = revision!(expected_revision)
      User.transaction do
        User.lock.find(actor.id)
        previous = PluginStore.get(NAMESPACE, storage_key)
        if (previous ? previous["revision"] : 0) != expected
          raise Store::Conflict, "This working draft changed in another tab. Reload the draft list before discarding it."
        end
        # Retain only a revision tombstone, not draft content. A delayed write
        # cannot recreate a draft after an explicit discard.
        unless PluginStore.set(NAMESPACE, storage_key, { "revision" => expected + 1, "payload" => nil })
          raise Schema::Invalid, "The working draft could not be discarded"
        end
      end
    end

    def self.metadata(entry)
      payload = entry.fetch("payload")
      name = payload.dig("state", "document", "name")
      { id: entry["id"], revision: entry["revision"], updated_at: entry["updated_at"],
        collection_id: payload["collection_id"], base_revision: payload["base_revision"],
        name: name.is_a?(String) ? name[0, Schema::MAX_LABEL] : "Untitled draft" }
    end
  end
end
