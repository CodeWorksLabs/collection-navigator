# frozen_string_literal: true
module CollectionNavigator
  class Presenter
    def initialize(guardian)
      @guardian = guardian
    end

    # One batched topic lookup per document, never one request per row. No shared
    # reader cache: moves, restrictions, deletion and unlisting apply every time.
    def topics(document)
      Topic.listable_topics.visible.secured(@guardian)
        .includes(:category)
        .where(id: Schema.topic_ids(document))
        .select { |t| @guardian.can_see?(t) }
        .index_by(&:id)
    end

    def call(record, full: true)
      doc = record.document
      allowed = topics(doc)
      landing = allowed[doc["landing_topic_id"]]
      return nil unless landing
      result = { id: record.id, name: doc["name"], landing_url: landing.relative_url, revision: record.revision }
      return result unless full
      children = doc["nodes"].group_by { |n| n["parent_id"] }
      result[:initial_expansion] = doc["initial_expansion"]
      project = lambda do |parent|
        (children[parent] || []).sort_by { |n| n["position"] }.filter_map do |node|
          if node["kind"] == "topic"
            topic = allowed[node["topic_id"]]
            next unless topic
            { id: node["id"], kind: "topic", label: node["label"].presence || topic.title, topic_id: topic.id, url: topic.relative_url }
          else
            descendants = project.call(node["id"])
            overview = allowed[node["overview_topic_id"]]
            next if descendants.empty? && !overview
            { id: node["id"], kind: "group", label: node["label"], expanded: node["expanded"], children: descendants,
              topic_id: overview&.id, url: overview&.relative_url }
          end
        end
      end
      result[:nodes] = project.call(nil)
      result
    end
  end
end
