package keys

import (
	"go.laravel.com/web"

	"app/serializers"
	"app/services"
)

func Index(r *web.Request) *web.Response {
	items, err := services.ListKeys(r, r.URL.Query().Get("workspaceId"))
	if err != nil {
		return web.Fail(err)
	}

	out := make([]serializers.APIKey, 0, len(items))
	for _, item := range items {
		out = append(out, serializers.APIKeyJSON(item))
	}

	return web.JSON(out)
}

func Show(r *web.Request) *web.Response {
	key, err := services.GetKey(r, r.PathValue("key_id"))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.APIKeyJSON(key))
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[services.KeyCreate]()
	if err != nil {
		return web.Fail(err)
	}

	key, secret, err := services.CreateKey(r, form)
	if err != nil {
		return web.Fail(err)
	}

	// The only response that ever carries the plaintext.
	return web.Created(serializers.CreatedAPIKeyJSON(key, secret))
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[services.KeyUpdate]()
	if err != nil {
		return web.Fail(err)
	}

	key, err := services.UpdateKey(r, r.PathValue("key_id"), form)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.APIKeyJSON(key))
}

func Destroy(r *web.Request) *web.Response {
	if err := services.DeleteKey(r, r.PathValue("key_id")); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}
