# frozen_string_literal: true
require "rails_helper"

RSpec.describe "Collection Navigator private working drafts" do
  fab!(:admin)
  fab!(:other_admin) { Fabricate(:admin) }
  fab!(:user)
  before { SiteSetting.collection_navigator_enabled = true }

  def payload
    { format: 1, collection_id: nil, base_revision: nil,
      state: { document: { format: 1, name: "Unfinished", enabled: false,
        category_ids: [], topic_ids: [], landing_topic_id: nil,
        initial_expansion: "top_level", nodes: [] },
        itemEdit: { isNew: true, node: { id: SecureRandom.uuid, kind: "group", label: "Still typing" } } } }
  end
  def url(id)
    "/collection-navigator/admin/working-drafts/#{id}.json"
  end
  def save_draft(id, revision: 0, body: payload)
    put url(id), params: { expected_revision: revision, payload: body }, as: :json
  end

  it "requires an administrator for every draft endpoint" do
    sign_in(user)
    id = SecureRandom.uuid
    get "/collection-navigator/admin/working-drafts.json"
    expect([403, 404]).to include(response.status)
    save_draft(id)
    expect([403, 404]).to include(response.status)
    get url(id)
    expect([403, 404]).to include(response.status)
    delete url(id), params: { expected_revision: 0 }, as: :json
    expect([403, 404]).to include(response.status)
  end

  it "durably recovers incomplete work without creating a collection or saved version" do
    sign_in(admin)
    id = SecureRandom.uuid
    body = payload
    body[:state][:document][:name] = ""
    save_draft(id, body: body)
    expect(response.status).to eq(200)
    expect(response.parsed_body["revision"]).to eq(1)
    get url(id)
    expect(response.status).to eq(200)
    expect(response.parsed_body["payload"]).to eq(JSON.parse(body.to_json))
    expect(CollectionNavigator::Collection.count).to eq(0)
    expect(CollectionNavigator::SavedRevision.count).to eq(0)
    expect(response.headers["Cache-Control"]).to include("no-store")
  end

  it "isolates administrator draft content and metadata even when identities are known" do
    id = SecureRandom.uuid
    sign_in(admin)
    save_draft(id)
    sign_in(other_admin)
    get "/collection-navigator/admin/working-drafts.json"
    expect(response.parsed_body["drafts"]).to eq([])
    get url(id)
    expect(response.status).to eq(404)
    delete url(id), params: { expected_revision: 1 }, as: :json
    expect(response.status).to eq(409)
    sign_in(admin)
    get url(id)
    expect(response.status).to eq(200)
  end

  it "rejects stale writes without overwriting the newer draft" do
    sign_in(admin)
    id = SecureRandom.uuid
    save_draft(id)
    body = payload
    body[:state][:document][:name] = "Newer"
    save_draft(id, revision: 1, body: body)
    expect(response.status).to eq(200)
    save_draft(id, revision: 1)
    expect(response.status).to eq(409)
    get url(id)
    expect(response.parsed_body["payload"]["state"]["document"]["name"]).to eq("Newer")
    expect(response.parsed_body["revision"]).to eq(2)
  end

  it "preserves saved documents and history and retains the draft's original base revision" do
    sign_in(admin)
    topic = Fabricate(:topic)
    doc = JSON.parse(payload[:state][:document].to_json).merge("landing_topic_id" => topic.id)
    record = CollectionNavigator::Store.write!(document: doc, actor: admin)
    before = record.attributes.deep_dup
    history = CollectionNavigator::SavedRevision.where(collection_id: record.id).map(&:attributes)
    body = payload.merge(collection_id: record.id, base_revision: record.revision)
    body[:state][:document][:name] = "Working only"
    body[:state][:document][:landing_topic_id] = topic.id
    id = SecureRandom.uuid
    save_draft(id, body: body)
    expect(response.status).to eq(200)
    expect(record.reload.attributes).to eq(before)
    expect(CollectionNavigator::SavedRevision.where(collection_id: record.id).map(&:attributes)).to eq(history)
    CollectionNavigator::Store.write!(id: record.id, expected_revision: 1, document: doc.merge("name" => "Another save"), actor: other_admin)
    save_draft(id, revision: 1, body: body)
    expect(response.status).to eq(200)
    get url(id)
    expect(response.parsed_body["payload"]["base_revision"]).to eq(1)
    put "/collection-navigator/admin/collections/#{record.id}.json", params: { expected_revision: 1, document: body[:state][:document] }, as: :json
    expect(response.status).to eq(409)
    expect(record.reload.document["name"]).to eq("Another save")
    expect(record.revision).to eq(2)
  end

  it "discards only the chosen draft and prevents delayed recreation" do
    sign_in(admin)
    id = SecureRandom.uuid
    other = SecureRandom.uuid
    save_draft(id)
    save_draft(other)
    delete url(id), params: { expected_revision: 1 }, as: :json
    expect(response.status).to eq(200)
    get url(id)
    expect(response.status).to eq(404)
    save_draft(id)
    expect(response.status).to eq(409)
    save_draft(id, revision: 2)
    expect(response.status).to eq(409)
    get "/collection-navigator/admin/working-drafts.json"
    expect(response.parsed_body["drafts"].map { |d| d["id"] }).to eq([other])
  end

  it "validates request identity, format, size and revisions atomically" do
    sign_in(admin)
    id = SecureRandom.uuid
    save_draft(id)
    save_draft(id, revision: 1, body: payload.merge(format: 99))
    expect(response.status).to eq(422)
    save_draft(id, revision: "1")
    expect(response.status).to eq(422)
    save_draft("bad")
    expect(response.status).to eq(422)
    body = payload
    body[:state][:document][:name] = "x" * CollectionNavigator::WorkingDraftStore::MAX_BYTES
    save_draft(id, revision: 1, body: body)
    expect(response.status).to eq(422)
    get url(id)
    expect(response.parsed_body["revision"]).to eq(1)
  end

  it "bounds active drafts per user without deleting existing work" do
    sign_in(admin)
    stub_const(CollectionNavigator::WorkingDraftStore, :MAX_DRAFTS, 2) do
      2.times { save_draft(SecureRandom.uuid); expect(response.status).to eq(200) }
      save_draft(SecureRandom.uuid)
      expect(response.status).to eq(422)
      get "/collection-navigator/admin/working-drafts.json"
      expect(response.parsed_body["drafts"].length).to eq(2)
    end
  end

  it "bounds active enumeration and quota work despite substantial retained tombstones" do
    sign_in(admin)
    store = CollectionNavigator::WorkingDraftStore
    discarded_id = SecureRandom.uuid
    store.discard!(actor: admin, id: discarded_id, expected_revision: 0)
    row = PluginStoreRow.find_by!(plugin_name: store::NAMESPACE, key: store.key(admin, discarded_id))
    template = row.attributes.except("id")
    PluginStoreRow.insert_all!(Array.new(999) { template.merge("key" => store.key(admin, SecureRandom.uuid)) })
    tombstones_before = PluginStoreRow.where(plugin_name: store::NAMESPACE).order(:key).pluck(:key, :value)
    ids = Array.new(store::MAX_DRAFTS) { SecureRandom.uuid }
    ids.each { |id| save_draft(id); expect(response.status).to eq(200) }
    store.write!(actor: other_admin, id: SecureRandom.uuid, expected_revision: 0, payload: payload.deep_stringify_keys)

    RSpec::Mocks.with_temporary_scope do
      expect(PluginStore).to receive(:cast_value).exactly(store::MAX_DRAFTS).times.and_call_original
      expect(store.list(admin).map { |entry| entry[:id] }).to match_array(ids)
    end
    RSpec::Mocks.with_temporary_scope do
      expect(PluginStore).not_to receive(:cast_value)
      expect {
        store.write!(actor: admin, id: SecureRandom.uuid, expected_revision: 0, payload: payload.deep_stringify_keys)
      }.to raise_error(CollectionNavigator::Schema::Invalid, /20 working drafts/)
    end
    save_draft(ids.first, revision: 1)
    expect(response.status).to eq(200)
    delete url(ids.first), params: { expected_revision: 2 }, as: :json
    expect(response.status).to eq(200)
    replacement = SecureRandom.uuid
    save_draft(replacement)
    expect(response.status).to eq(200)
    save_draft(discarded_id)
    expect(response.status).to eq(409)
    save_draft(discarded_id, revision: 1)
    expect(response.status).to eq(409)
    save_draft(ids.first, revision: 3)
    expect(response.status).to eq(409)
    expect(store.list(admin).map { |entry| entry[:id] }).to match_array(ids.drop(1) + [replacement])
    expect(store.list(other_admin).length).to eq(1)
    expect(PluginStoreRow.where(plugin_name: store::NAMESPACE, key: tombstones_before.map(&:first)).order(:key).pluck(:key, :value)).to eq(tombstones_before)
    expect(CollectionNavigator::Collection.count).to eq(0)
    expect(CollectionNavigator::SavedRevision.count).to eq(0)
  end
end
