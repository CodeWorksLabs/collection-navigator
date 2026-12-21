# frozen_string_literal: true
CollectionNavigator::Engine.routes.draw do
  get "/context" => "reader#context"
  scope "/admin", constraints: AdminConstraint.new do
    get "/collections" => "admin#index"
    post "/collections" => "admin#create"
    post "/preview" => "admin#preview"
    get "/topics" => "admin#topics"
    get "/collections/:id" => "admin#show"
    put "/collections/:id" => "admin#update"
    get "/collections/:id/export" => "admin#export"
    get "/collections/:id/versions" => "admin#versions"
    post "/collections/:id/restore/:revision" => "admin#restore"
  end
end
Discourse::Application.routes.draw do
  mount ::CollectionNavigator::Engine, at: "/collection-navigator"
  get "/admin/plugins/collection-navigator/collections" => "collection_navigator/admin#index",
      constraints: AdminConstraint.new
end
