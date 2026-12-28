# frozen_string_literal: true
require "minitest/autorun"
require_relative "../lib/collection_navigator/schema"

class CollectionSchemaTest < Minitest::Test
  Schema = CollectionNavigator::Schema
  def document
    { "format" => 1, "name" => "Enrolled bill", "enabled" => false,
      "category_ids" => [5, 17], "topic_ids" => [], "landing_topic_id" => 12,
      "initial_expansion" => "top_level", "nodes" => [
        { "id" => "00000000-0000-4000-8000-000000000001", "kind" => "group", "label" => "Title I", "parent_id" => nil, "position" => 0 },
        { "id" => "00000000-0000-4000-8000-000000000002", "kind" => "topic", "label" => nil, "topic_id" => 23, "parent_id" => "00000000-0000-4000-8000-000000000001", "position" => 0 },
      ] }
  end
  def test_valid_cross_category_document_and_reference_enumeration
    assert_equal document, Schema.validate!(document)
    assert_equal [12, 23], Schema.topic_ids(document)
  end
  def test_export_identity_is_only_regenerated_for_new_collection
    d = document
    copied = Schema.reidentify(d)
    refute_equal d["nodes"][0]["id"], copied["nodes"][0]["id"]
    assert_equal copied["nodes"][0]["id"], copied["nodes"][1]["parent_id"]
    assert_equal 23, copied["nodes"][1]["topic_id"]
  end
  def test_rejects_cycle_and_missing_parent
    d = document; d["nodes"][0]["parent_id"] = d["nodes"][0]["id"]
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
    d = document; d["nodes"][1]["parent_id"] = SecureRandom.uuid
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
  end
  def test_rejects_duplicate_topics_positions_and_unknown_fields
    d = document; duplicate = d["nodes"][1].merge("id" => SecureRandom.uuid, "position" => 1); d["nodes"] << duplicate
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
    d = document; d["nodes"][1]["parent_id"] = nil
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
    d = document; d["nodes"][0]["html"] = "<script>"
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
  end
  def test_rejects_external_or_noninteger_targets
    d = document; d["nodes"][1]["topic_id"] = "https://example.com"
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
    d = document; d["category_ids"] = [5, 5]
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
  end
  def test_rejects_unsupported_format_and_oversized_labels
    d = document; d["format"] = 2
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
    d = document; d["name"] = "x" * 501
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
  end
  def test_accepts_deep_legislative_hierarchy_and_rejects_beyond_limit
    d = document; d["nodes"] = []; parent = nil
    64.times do |i|
      item = { "id" => SecureRandom.uuid, "parent_id" => parent, "position" => 0, "kind" => "group", "label" => "Level #{i}" }
      d["nodes"] << item; parent = item["id"]
    end
    assert_equal 64, Schema.validate!(d)["nodes"].length
    d["nodes"] << { "id" => SecureRandom.uuid, "parent_id" => parent, "position" => 0, "kind" => "topic", "topic_id" => 44 }
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
  end

  def test_accepts_omitted_root_parent_and_sparse_safe_order_without_rewriting_data
    d = document
    d["nodes"][0].delete("parent_id")
    d["nodes"][0]["position"] = 9_007_199_254_740_991
    before = JSON.generate(d)
    assert_equal d, Schema.validate!(d)
    assert_equal before, JSON.generate(d)
  end

  def test_rejects_positions_above_javascript_safe_integer_range
    d = document
    d["nodes"][0]["position"] = 9_007_199_254_740_992
    assert_raises(Schema::Invalid) { Schema.validate!(d) }
  end
end
