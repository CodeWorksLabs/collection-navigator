# frozen_string_literal: true
require "json"
require "securerandom"

module CollectionNavigator
  # Format is deliberately independent of any other Discourse plugin.
  class Schema
    FORMAT = 1
    MAX_BYTES = 4 * 1024 * 1024
    MAX_NODES = 10_000
    MAX_DEPTH = 64
    MAX_LABEL = 500
    UUID = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i
    DOCUMENT_KEYS = %w[format name enabled category_ids topic_ids landing_topic_id initial_expansion nodes]
    NODE_KEYS = %w[id parent_id position kind label topic_id overview_topic_id expanded]
    class Invalid < StandardError; end

    def self.validate!(input)
      fail! "Document must be an object" unless input.is_a?(Hash)
      fail! "Document exceeds #{MAX_BYTES} bytes" if JSON.generate(input).bytesize > MAX_BYTES
      fail! "Unknown document fields" unless (input.keys - DOCUMENT_KEYS).empty?
      fail! "Unsupported format" unless input["format"] == FORMAT
      label!(input["name"], required: true)
      boolean!(input["enabled"])
      ids!(input["category_ids"])
      ids!(input["topic_ids"])
      positive!(input["landing_topic_id"])
      fail! "Unknown initial expansion" unless %w[expanded top_level collapsed].include?(input["initial_expansion"])
      nodes = input["nodes"]
      fail! "Nodes must be an array of at most #{MAX_NODES} items" unless nodes.is_a?(Array) && nodes.size <= MAX_NODES
      by_id = {}
      topics = {}
      positions = {}
      nodes.each do |n|
        fail! "Invalid item" unless n.is_a?(Hash) && (n.keys - NODE_KEYS).empty?
        fail! "Invalid item identity" unless n["id"].is_a?(String) && UUID.match?(n["id"])
        fail! "Duplicate item identity" if by_id.key?(n["id"])
        by_id[n["id"]] = n
        fail! "Unknown item kind" unless %w[group topic].include?(n["kind"])
        label!(n["label"], required: n["kind"] == "group")
        fail! "Invalid parent identity" unless n["parent_id"].nil? || (n["parent_id"].is_a?(String) && UUID.match?(n["parent_id"]))
        fail! "Position must be a nonnegative safe integer" unless n["position"].is_a?(Integer) && n["position"].between?(0, 9_007_199_254_740_991)
        slot = [n["parent_id"], n["position"]]
        fail! "Duplicate sibling position" if positions[slot]
        positions[slot] = true
        boolean!(n["expanded"]) unless n["expanded"].nil?
        if n["kind"] == "topic"
          positive!(n["topic_id"])
          fail! "A topic has one placement per collection" if topics[n["topic_id"]]
          topics[n["topic_id"]] = true
          fail! "Topic items cannot have an overview" unless n["overview_topic_id"].nil?
        else
          fail! "Groups use overview_topic_id, not topic_id" unless n["topic_id"].nil?
          positive!(n["overview_topic_id"]) unless n["overview_topic_id"].nil?
        end
      end
      nodes.each do |n|
        seen = { n["id"] => true }
        parent = n["parent_id"]
        depth = 1
        while parent
          fail! "Circular branch" if seen[parent]
          seen[parent] = true
          p = by_id[parent]
          fail! "Missing parent" unless p
          fail! "Only groups can contain items" unless p["kind"] == "group"
          depth += 1
          fail! "Branch exceeds #{MAX_DEPTH} levels" if depth > MAX_DEPTH
          parent = p["parent_id"]
        end
      end
      JSON.parse(JSON.generate(input))
    rescue JSON::GeneratorError, EncodingError => e
      fail! "Invalid JSON encoding: #{e.message}"
    end

    def self.topic_ids(document)
      ([document["landing_topic_id"]] + document["topic_ids"] + document["nodes"].flat_map { |n| [n["topic_id"], n["overview_topic_id"]] }).compact.uniq
    end

    def self.reidentify(document)
      copy = JSON.parse(JSON.generate(document))
      ids = copy["nodes"].to_h { |n| [n["id"], SecureRandom.uuid] }
      copy["nodes"].each do |n|
        n["id"] = ids.fetch(n["id"])
        n["parent_id"] = ids.fetch(n["parent_id"]) if n["parent_id"]
      end
      copy
    end

    def self.label!(value, required: false)
      return if !required && value.nil?
      fail! "Labels must be plain text up to #{MAX_LABEL} characters" unless value.is_a?(String) && value.length <= MAX_LABEL && !value.match?(/[\x00-\x08\x0b\x0c\x0e-\x1f]/)
      fail! "A name or group label is required" if required && value.strip.empty?
    end
    def self.positive!(value)
      fail! "Topic IDs must be positive safe integers" unless value.is_a?(Integer) && value.positive? && value <= 9_007_199_254_740_991
    end
    def self.ids!(value)
      fail! "Contexts must be unique positive integer arrays" unless value.is_a?(Array) && value.uniq == value && value.size <= MAX_NODES
      value.each { |id| positive!(id) }
    end
    def self.boolean!(value)
      fail! "Expected a boolean" unless value == true || value == false
    end
    def self.fail!(message)
      raise Invalid, message
    end
  end
end
