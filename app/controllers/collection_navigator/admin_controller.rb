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
    def working_drafts
      render json: { drafts: WorkingDraftStore.list(current_user) }
    end
    def working_draft
      render json: WorkingDraftStore.read(current_user, params[:id])
    end
    def save_working_draft
      raise Schema::Invalid, "Working draft request exceeds the navigation limit" if request.raw_post.bytesize > WorkingDraftStore::MAX_BYTES + 65_536
      value = params.require(:payload)
      value = value.to_unsafe_h if value.respond_to?(:to_unsafe_h)
      entry = WorkingDraftStore.write!(actor: current_user, id: params[:id], expected_revision: params[:expected_revision], payload: value)
      render json: WorkingDraftStore.metadata(entry)
    end
    def discard_working_draft
      WorkingDraftStore.discard!(actor: current_user, id: params[:id], expected_revision: params[:expected_revision])
      render json: { discarded: true }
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
      raw_categories = Array(params[:category_ids])
      unless raw_categories.size <= 100 && raw_categories.all? { |id| id.to_s.match?(/\A[1-9]\d*\z/) && id.to_s.length <= 10 }
        raise Schema::Invalid, "Choose valid source category IDs (at most 100)"
      end
      categories = raw_categories.map(&:to_i).uniq
      page_value = params[:page].presence || "1"
      unless page_value.to_s.match?(/\A[1-9]\d*\z/) && page_value.to_s.length <= 4
        raise Schema::Invalid, "Choose a valid results page (1 to 9999)"
      end
      page = page_value.to_i
      per_page = 50
      scope = Topic.listable_topics.secured(guardian)
      scope = scope.where(category_id: categories) if categories.present?
      if params[:id].present?
        scope = scope.where(id: params[:id].to_i)
      else
        query = params[:q].to_s.strip[0, 200]
        if query.empty? && categories.empty?
          return render json: { topics: [], total: 0, page: page, per_page: per_page, has_more: false }
        end
        scope = scope.where("title ILIKE ?", "%#{ActiveRecord::Base.sanitize_sql_like(query)}%") if query.present?
      end
      total = scope.count
      rows = scope.order(:id).offset((page - 1) * per_page).limit(per_page).pluck(:id, :title, :visible, :category_id)
      names = Category.where(id: rows.map(&:last).uniq).pluck(:id, :name).to_h
      render json: {
        topics: rows.map { |id, title, visible, category_id| { id: id, title: title, visible: visible, category_id: category_id, category_name: names[category_id] } },
        total: total, page: page, per_page: per_page, has_more: page * per_page < total,
      }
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
