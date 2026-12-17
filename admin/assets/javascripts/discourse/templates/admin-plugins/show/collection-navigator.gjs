import CollectionNavigatorEditor from "discourse/plugins/collection-navigator/discourse/components/collection-navigator-editor";

export default <template>
  <CollectionNavigatorEditor @catalog={{@controller.model}} />
</template>
