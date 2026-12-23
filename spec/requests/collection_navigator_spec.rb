# frozen_string_literal: true
require "rails_helper"

RSpec.describe "Collection Navigator" do
  fab!(:admin)
  fab!(:user)
  fab!(:category)
  fab!(:landing) { Fabricate(:topic, category: category) }
  fab!(:linked) { Fabricate(:topic) }

  before { SiteSetting.collection_navigator_enabled = true }

  def document
    { "format" => 1, "name" => "Collection", "enabled" => true,
      "category_ids" => [category.id], "topic_ids" => [],
      "landing_topic_id" => landing.id, "initial_expansion" => "top_level",
      "nodes" => [
        { "id" => SecureRandom.uuid, "parent_id" => nil, "position" => 0, "kind" => "group", "label" => "Branch" },
      ] }
  end

  def create_collection
    doc = document
    doc["nodes"] << { "id" => SecureRandom.uuid, "parent_id" => doc["nodes"][0]["id"], "position" => 0,
                      "kind" => "topic", "topic_id" => linked.id, "label" => nil }
    CollectionNavigator::Store.write!(document: doc, actor: admin)
  end

  it "rejects non-administrator reads and writes" do
    sign_in(user)
    get "/collection-navigator/admin/collections.json"
    expect([403, 404]).to include(response.status)
    post "/collection-navigator/admin/collections.json", params: { document: document }
    expect([403, 404]).to include(response.status)
    expect(CollectionNavigator::Collection.count).to eq(0)
  end

  it "saves immutable versions and refuses stale edits without partial writes" do
    sign_in(admin)
    record = create_collection
    updated = record.document.merge("name" => "Updated")
    put "/collection-navigator/admin/collections/#{record.id}.json", params: { document: updated, expected_revision: 1 }, as: :json
    expect(response.status).to eq(200)
    expect(response.parsed_body["revision"]).to eq(2)
    put "/collection-navigator/admin/collections/#{record.id}.json", params: { document: updated.merge("name" => "Stale"), expected_revision: 1 }, as: :json
    expect(response.status).to eq(409)
    expect(record.reload.document["name"]).to eq("Updated")
    expect(CollectionNavigator::SavedRevision.where(collection_id: record.id).count).to eq(2)
  end

  it "keeps invalid imports atomic and refuses new nonexistent targets" do
    sign_in(admin)
    record = create_collection
    invalid = record.document.deep_dup
    invalid["nodes"][0]["parent_id"] = invalid["nodes"][0]["id"]
    put "/collection-navigator/admin/collections/#{record.id}.json", params: { document: invalid, expected_revision: 1 }, as: :json
    expect(response.status).to eq(422)
    expect(record.reload.revision).to eq(1)
    invalid = record.document.deep_dup
    invalid["nodes"][1]["topic_id"] = 2_000_000_000
    put "/collection-navigator/admin/collections/#{record.id}.json", params: { document: invalid, expected_revision: 1 }, as: :json
    expect(response.status).to eq(422)
    expect(record.reload.revision).to eq(1)
  end

  it "projects authorized cross-category topics and custom labels without copying content" do
    record = create_collection
    get "/collection-navigator/context.json", params: { topic_id: linked.id, collection_id: record.id }
    expect(response.status).to eq(200)
    expect(response.parsed_body.dig("collection", "nodes", 0, "children", 0, "topic_id")).to eq(linked.id)
    expect(response.headers["Cache-Control"]).to include("no-store")
    expect(linked.reload.category_id).not_to eq(category.id)
  end

  it "immediately removes unlisted and deleted topics and prunes now-empty groups" do
    record = create_collection
    linked.update!(visible: false)
    get "/collection-navigator/context.json", params: { category_id: category.id }
    expect(response.parsed_body.dig("collection", "nodes")).to eq([])
    expect(response.body).not_to include(linked.title)
    linked.update!(visible: true)
    linked.trash!(admin)
    get "/collection-navigator/context.json", params: { category_id: category.id }
    expect(response.parsed_body.dig("collection", "nodes")).to eq([])
    expect(record.reload.revision).to eq(1)
  end

  it "rechecks category restrictions rather than trusting saved topic metadata" do
    create_collection
    private_category = Fabricate(:category, read_restricted: true)
    linked.update!(category: private_category)
    get "/collection-navigator/context.json", params: { category_id: category.id }
    expect(response.parsed_body.dig("collection", "nodes")).to eq([])
    expect(response.body).not_to include(linked.title)
    get "/collection-navigator/context.json", params: { topic_id: linked.id }
    expect(response.status).to eq(404)
  end

  it "does not disclose collection metadata when its landing is inaccessible" do
    create_collection
    landing.update!(visible: false)
    get "/collection-navigator/context.json", params: { category_id: category.id }
    expect(response.parsed_body).to eq("collections" => [], "collection" => nil)
  end

  it "creates fresh identities for new collections and restores same-collection identities" do
    sign_in(admin)
    original = create_collection
    post "/collection-navigator/admin/collections.json", params: { document: original.document }, as: :json
    expect(response.status).to eq(201)
    expect(response.parsed_body.dig("document", "nodes", 0, "id")).not_to eq(original.document["nodes"][0]["id"])
    CollectionNavigator::Store.write!(id: original.id, expected_revision: 1, document: original.document.merge("nodes" => []), actor: admin)
    post "/collection-navigator/admin/collections/#{original.id}/restore/1.json", params: { expected_revision: 2 }
    expect(response.status).to eq(200)
    expect(response.parsed_body.dig("document", "nodes", 0, "id")).to eq(original.document["nodes"][0]["id"])
    expect(response.parsed_body["revision"]).to eq(3)
  end

  it "validates a preview and resolves references without saving a collection" do
    sign_in(admin)
    doc = document
    post "/collection-navigator/admin/preview.json", params: { document: doc }, as: :json
    expect(response.status).to eq(200)
    expect(response.parsed_body.dig("references", landing.id.to_s, "title")).to eq(landing.title)
    expect(CollectionNavigator::Collection.count).to eq(0)
    expect(CollectionNavigator::SavedRevision.count).to eq(0)
  end

  it "serves the administrator editor HTML on a direct load" do
    sign_in(admin)
    get "/admin/plugins/collection-navigator/collections"
    expect(response.status).to eq(200)
    expect(response.media_type).to eq("text/html")
  end

  it "requires an administrator for the topic picker" do
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id] }
    expect([403, 404]).to include(response.status)
    sign_in(user)
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id] }
    expect([403, 404]).to include(response.status)
  end

  it "browses a source category without a query, includes category identity and writes nothing" do
    sign_in(admin)
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id] }
    expect(response.status).to eq(200)
    body = response.parsed_body
    expect(body["topics"].map { |t| t["id"] }).to include(landing.id)
    expect(body["topics"].all? { |t| t["category_id"] == category.id }).to eq(true)
    expect(body["topics"].find { |t| t["id"] == landing.id }["category_name"]).to eq(category.name)
    expect(body["page"]).to eq(1)
    expect(body["per_page"]).to eq(50)
    expect(response.headers["Cache-Control"]).to include("no-store")
    expect(CollectionNavigator::Collection.count).to eq(0)
    expect(CollectionNavigator::SavedRevision.count).to eq(0)
  end

  it "combines source categories and searches numeric title text rather than treating it as an ID" do
    sign_in(admin)
    other = Fabricate(:category)
    excluded = Fabricate(:category)
    first = Fabricate(:topic, category: category, title: "Picker 10101 Law as Amended")
    second = Fabricate(:topic, category: other, title: "Picker 10101 Impact")
    outside = Fabricate(:topic, category: excluded, title: "Picker 10101 Other")
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id, other.id], q: "10101" }
    expect(response.status).to eq(200)
    ids = response.parsed_body["topics"].map { |t| t["id"] }
    expect(ids).to contain_exactly(first.id, second.id)
    expect(ids).not_to include(outside.id)
    expect(response.parsed_body["total"]).to eq(2)
    get "/collection-navigator/admin/topics.json", params: { id: first.id }
    expect(response.parsed_body["topics"].map { |t| t["id"] }).to eq([first.id])
  end

  it "pages results in stable topic-ID order without duplicate rows" do
    sign_in(admin)
    topics = 52.times.map { |i| Fabricate(:topic, category: category, title: "CN picker pagination #{i}") }
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id], q: "CN picker pagination", page: 1 }
    first = response.parsed_body
    expect(first["topics"].size).to eq(50)
    expect(first["total"]).to eq(52)
    expect(first["has_more"]).to eq(true)
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id], q: "CN picker pagination", page: 2 }
    second = response.parsed_body
    expect(second["topics"].size).to eq(2)
    expect(second["has_more"]).to eq(false)
    expect((first["topics"] + second["topics"]).map { |t| t["id"] }).to eq(topics.map(&:id).sort)
  end

  it "omits deleted topics, retains the unlisted warning and rejects malformed filters" do
    sign_in(admin)
    removed = Fabricate(:topic, category: category, title: "Picker hidden deleted")
    unlisted = Fabricate(:topic, category: category, title: "Picker hidden unlisted", visible: false)
    removed.trash!(admin)
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id], q: "Picker hidden" }
    expect(response.parsed_body["topics"].map { |t| t["id"] }).to eq([unlisted.id])
    expect(response.parsed_body["topics"][0]["visible"]).to eq(false)
    get "/collection-navigator/admin/topics.json", params: { category_ids: ["bad"] }
    expect(response.status).to eq(422)
    get "/collection-navigator/admin/topics.json", params: { category_ids: [category.id], page: 0 }
    expect(response.status).to eq(422)
  end
end
