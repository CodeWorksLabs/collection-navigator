import Component from "@glimmer/component";
import { fn } from "@ember/helper";
import { on } from "@ember/modifier";
import { action } from "@ember/object";
import { service } from "@ember/service";
import { eq } from "discourse/truth-helpers";
import { collectionUrl } from "../lib/collection-navigation";

export default class CollectionNavigatorSidebar extends Component {
  @service collectionNavigator;
  @service sidebarState;

  get visible() {
    return (
      this.collectionNavigator.collection && this.sidebarState.showMainPanel
    );
  }

  get rows() {
    return this.collectionNavigator.rows.map((row) => ({
      ...row,
      url: collectionUrl(row.url, this.collectionNavigator.collection.id),
      style: `padding-inline-start: min(${0.5 + row.depth * 0.75}rem, 35%);`,
      ariaCurrent: row.active ? "page" : undefined,
    }));
  }

  @action
  filter(event) {
    this.collectionNavigator.query = event.target.value;
  }

  @action
  choose(event) {
    this.collectionNavigator.choose(event.target.value);
    this.args.outletArgs?.toggleNavigationMenu?.();
  }

  @action
  link(event) {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    // Core's topic SPA routing does not retain this plugin's query parameter.
    // Use ordinary page navigation, retaining canonical URLs and browser history.
    event.preventDefault();
    event.stopPropagation();
    const url = event.currentTarget.getAttribute("href");
    this.args.outletArgs?.toggleNavigationMenu?.();
    window.location.assign(url);
  }

  get landingUrl() {
    return collectionUrl(
      this.collectionNavigator.collection?.landing_url,
      this.collectionNavigator.collection?.id
    );
  }

  @action
  toggle(row) {
    this.collectionNavigator.change("toggle", row.id, row.open);
  }

  @action
  expand() {
    this.collectionNavigator.change("all", true);
  }

  @action
  collapse() {
    this.collectionNavigator.change("all", false);
  }

  @action
  async reset() {
    await this.collectionNavigator.restoreDefaults();
  }

  get rootOpen() {
    this.collectionNavigator.tick;
    return this.collectionNavigator.view?.rootOpen(
      this.collectionNavigator.query
    );
  }

  @action
  toggleRoot() {
    this.collectionNavigator.change("toggle", "@root", this.rootOpen);
  }

  @action
  leave() {
    this.collectionNavigator.leave();
    this.args.outletArgs?.toggleNavigationMenu?.();
  }

  <template>
    {{#if this.visible}}
      <section class="collection-navigator" aria-label="Topic collection">
        <div data-sidebar-keep-open><button
            type="button"
            class="cn-disclosure"
            aria-expanded={{if this.rootOpen "true" "false"}}
            data-sidebar-keep-open
            {{on "click" this.toggleRoot}}
          >{{if this.rootOpen "▾" "▸"}}
            {{this.collectionNavigator.collection.name}}</button></div>
        {{#unless this.rootOpen}}
          <div class="cn-actions" data-sidebar-keep-open>
            <button
              type="button"
              class="btn btn-default"
              data-sidebar-keep-open
              {{on "click" this.toggleRoot}}
            >Open</button>
          </div>
        {{/unless}}
        {{#if this.rootOpen}}
          <div data-sidebar-keep-open>
            <label>Collection
              <select
                value={{this.collectionNavigator.collection.id}}
                {{on "change" this.choose}}
              >
                {{#each this.collectionNavigator.collections as |collection|}}
                  <option
                    value={{collection.id}}
                    selected={{eq
                      collection.id
                      this.collectionNavigator.collection.id
                    }}
                  >{{collection.name}}</option>
                {{/each}}
              </select>
            </label>
            <label>Filter this collection
              <input
                type="search"
                value={{this.collectionNavigator.query}}
                {{on "input" this.filter}}
              />
            </label>
            <div class="cn-actions">
              <button
                type="button"
                class="btn btn-default"
                data-sidebar-keep-open
                {{on "click" this.expand}}
              >Expand all</button>
              <button
                type="button"
                class="btn btn-default"
                data-sidebar-keep-open
                {{on "click" this.collapse}}
              >Collapse</button>
              <button
                type="button"
                class="btn btn-default"
                data-sidebar-keep-open
                title="Restore this collection's default expansion in this browser"
                {{on "click" this.reset}}
              >Restore default view</button>
            </div>
          </div>
          {{#if this.collectionNavigator.path.length}}
            <p class="cn-path" aria-label="Current path">{{#each
                this.collectionNavigator.path
                as |item|
              }}<span>{{item.label}}</span>{{/each}}</p>
          {{/if}}
          <ul class="cn-tree">
            {{#each this.rows key="id" as |row|}}
              <li class={{if row.active "cn-active"}} style={{row.style}}>
                {{#if row.group}}
                  <button
                    type="button"
                    class="cn-disclosure"
                    aria-expanded={{if row.open "true" "false"}}
                    data-sidebar-keep-open
                    {{on "click" (fn this.toggle row)}}
                  >
                    <span aria-hidden="true">{{if row.open "▾" "▸"}}</span><span
                    >{{row.label}}</span>
                  </button>
                  {{#if row.url}}<a
                      href={{row.url}}
                      aria-current={{row.ariaCurrent}}
                      class="cn-overview"
                      {{on "click" this.link}}
                    >Overview<span class="sr-only">:
                        {{row.label}}</span></a>{{/if}}
                {{else}}
                  <a
                    href={{row.url}}
                    aria-current={{row.ariaCurrent}}
                    {{on "click" this.link}}
                  >{{row.label}}</a>
                {{/if}}
              </li>
            {{else}}
              <li>No matching topics.</li>
            {{/each}}
          </ul>
        {{/if}}
        <div data-sidebar-keep-open><button
            type="button"
            class="btn btn-default"
            data-sidebar-keep-open
            {{on "click" this.leave}}
          >Go to forum</button></div>
        <nav class="cn-links" aria-label="Collection links">
          <a href={{this.landingUrl}} {{on "click" this.link}}>Collection
            overview</a>
          <a href="/search" {{on "click" this.link}}>Search the forum</a>
        </nav>
      </section>
    {{else if this.collectionNavigator.returnTarget}}
      <div class="collection-navigator-return" data-sidebar-keep-open>
        <a
          class="btn btn-default cn-return-link"
          href={{this.collectionNavigator.returnTarget.url}}
          {{on "click" this.link}}
        >Return to {{this.collectionNavigator.returnTarget.name}}</a>
      </div>
    {{/if}}
  </template>
}
