# frozen_string_literal: true
module CollectionNavigator
  class ReaderController < ::ApplicationController
    requires_plugin PLUGIN_NAME
    def context
      response.headers["Cache-Control"] = "no-store, private"
      return render json: { collections: [], collection: nil } unless SiteSetting.collection_navigator_enabled
      topic = Topic.listable_topics.visible.secured(guardian).find_by(id: params[:topic_id].to_i) if params[:topic_id].present?
      raise Discourse::NotFound if params[:topic_id].present? && (!topic || !guardian.can_see?(topic))
      category = topic&.category || Category.find_by(id: params[:category_id].to_i)
      raise Discourse::NotFound if category && !guardian.can_see?(category)
      presenter = Presenter.new(guardian)
      candidates = Collection.order(:created_at).filter_map do |record|
        doc = record.document
        next unless doc["enabled"]
        matches = (category && doc["category_ids"].include?(category.id)) ||
          (topic && (doc["topic_ids"].include?(topic.id) || Schema.topic_ids(doc).include?(topic.id)))
        next unless matches
        [record, presenter.call(record, full: false)]
      end.select { |_, summary| summary }
      selected = candidates.find { |r, _| r.id == params[:collection_id] } || candidates.first
      render json: { collections: candidates.map(&:last), collection: selected && presenter.call(selected.first) }
    end
  end
end
