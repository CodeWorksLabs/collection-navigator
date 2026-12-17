import Component from "@glimmer/component";
import { fn } from "@ember/helper";
import { on } from "@ember/modifier";
import { action } from "@ember/object";
import { service } from "@ember/service";
import DiscourseURL from "discourse/lib/url";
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
    const close = this.args.outletArgs?.toggleNavigationMenu;
    if (
      !close ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    // The hamburger outlet supplies its own closer. Handle this event here so
    // Core's document click handler cannot toggle the same menu a second time.
    event.preventDefault();
    event.stopPropagation();
    DiscourseURL.routeTo(event.currentTarget.getAttribute("href"));
    close();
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
  reset() {
    this.collectionNavigator.change("reset");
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
  }

  @action
  resume() {
    this.collectionNavigator.resume();
  }

  <template>
    {{#if this.visible}}
      <section class="collection-navigator" aria-label="Topic collection">
        <div data-sidebar-keep-open><button
            type="button"
            class="cn-disclosure"
            aria-expanded={{this.rootOpen}}
            data-sidebar-keep-open
            {{on "click" this.toggleRoot}}
          >{{if this.rootOpen "▾" "▸"}}
            {{this.collectionNavigator.collection.name}}</button></div>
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
                data-sidebar-keep-open
                {{on "click" this.expand}}
              >Expand all</button>
              <button
                type="button"
                data-sidebar-keep-open
                {{on "click" this.collapse}}
              >Collapse all</button>
              <button
                type="button"
                data-sidebar-keep-open
                {{on "click" this.reset}}
              >Reset view</button>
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
                    aria-expanded={{row.open}}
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
            data-sidebar-keep-open
            {{on "click" this.leave}}
          >Back to forum</button></div>
        <a href="/search" {{on "click" this.link}}>Search the forum</a>
        <a href={{this.landingUrl}} {{on "click" this.link}}>Collection overview</a>
      </section>
    {{else if this.collectionNavigator.suppressed}}
      <div data-sidebar-keep-open><button
          type="button"
          data-sidebar-keep-open
          {{on "click" this.resume}}
        >Show collection navigation</button></div>
    {{/if}}
  </template>
}
