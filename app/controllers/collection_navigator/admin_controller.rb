# frozen_string_literal: true
module CollectionNavigator
  class AdminController < ::Admin::AdminController
    requires_plugin PLUGIN_NAME
    before_action :ensure_admin
    before_action { response.headers["Cache-Control"] = "no-store, private" }
    rescue_from Schema::Invalid do |e|
      render json: { errors: [e.message] }, status: 422
    end
    rescue_from Store::Conflict do |e|
      render json: { errors: [e.message] }, status: 409
    end

    def index
      render json: {
        collections: Collection.order(:created_at).map { |r| { id: r.id, name: r.document["name"], enabled: r.document["enabled"], revision: r.revision } },
        categories: Category.order(:name).pluck(:id, :name).map { |id, name| { id: id, name: name } },
      }
    end
    def show
      render json: detail(Collection.find(params[:id]))
    end
    def preview
      document = Schema.validate!(input_document)
      references = references_for(document)
      missing = Schema.topic_ids(document).reject { |id| references.key?(id) }
      unlisted = references.select { |_, value| !value[:visible] }.keys
      render json: { references: references, missing_topic_ids: missing, unlisted_topic_ids: unlisted }
    end
    def create
      record = Store.write!(document: input_document, actor: current_user, new_identity: true)
      render json: detail(record), status: 201
    end
    def update
      record = Store.write!(id: params[:id], expected_revision: params[:expected_revision].to_i, document: input_document, actor: current_user)
      render json: detail(record)
    end
    def export
      record = Collection.find(params[:id])
      render json: { format: Schema::FORMAT, collection_id: record.id, revision: record.revision, document: record.document }
    end
    def versions
      render json: { versions: SavedRevision.where(collection_id: params[:id]).order(revision: :desc).pluck(:revision, :created_at, :user_id).map { |r, t, u| { revision: r, created_at: t, user_id: u } } }
    end
    def restore
      previous = SavedRevision.find_by!(collection_id: params[:id], revision: params[:revision].to_i)
      record = Store.write!(id: params[:id], expected_revision: params[:expected_revision].to_i, document: previous.document, actor: current_user, allow_missing_ids: Schema.topic_ids(previous.document))
      render json: detail(record)
    end
    def topics
      scope = Topic.listable_topics.order(id: :desc)
      if params[:id].present?
        scope = scope.where(id: params[:id].to_i)
      else
        query = params[:q].to_s.strip[0, 200]
        return render json: { topics: [] } if query.empty?
        scope = scope.where("title ILIKE ?", "%#{ActiveRecord::Base.sanitize_sql_like(query)}%")
      end
      render json: { topics: scope.limit(30).pluck(:id, :title, :visible).map { |id, title, visible| { id: id, title: title, visible: visible } } }
    end

    private
    def input_document
      raise Schema::Invalid, "Request exceeds the navigation limit" if request.raw_post.bytesize > Schema::MAX_BYTES + 65_536
      value = params.require(:document)
      value.respond_to?(:to_unsafe_h) ? value.to_unsafe_h : value
    end
    def detail(record)
      { id: record.id, revision: record.revision, document: record.document, references: references_for(record.document) }
    end
    def references_for(document)
      Topic.listable_topics.where(id: Schema.topic_ids(document)).pluck(:id, :title, :visible).to_h { |id, title, visible| [id, { title: title, visible: visible }] }
    end
  end
end
