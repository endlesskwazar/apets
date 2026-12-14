package providers

import (
	"go.laravel.com/web"

	"app/serializers"
	"app/services"
	"app/upstream"
)

func Index(r *web.Request) *web.Response {
	items, err := services.ListProviders(r)
	if err != nil {
		return web.Fail(err)
	}

	out := make([]serializers.Provider, 0, len(items))
	for _, item := range items {
		out = append(out, serializers.ProviderJSON(item))
	}

	return web.JSON(out)
}

func Show(r *web.Request) *web.Response {
	provider, err := services.GetProvider(r, r.PathValue("provider_id"))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.ProviderJSON(provider))
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[services.ProviderCreate]()
	if err != nil {
		return web.Fail(err)
	}

	provider, err := services.CreateProvider(r, form)
	if err != nil {
		return web.Fail(err)
	}

	return web.Created(serializers.ProviderJSON(provider))
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[services.ProviderUpdate]()
	if err != nil {
		return web.Fail(err)
	}

	provider, err := services.UpdateProvider(r, r.PathValue("provider_id"), form)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.ProviderJSON(provider))
}

func Destroy(r *web.Request) *web.Response {
	if err := services.DeleteProvider(r, r.PathValue("provider_id")); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}

// UpstreamModels reads {baseUrl}/models so the dashboard can offer a picker.
func UpstreamModels(r *web.Request) *web.Response {
	provider, err := services.GetProvider(r, r.PathValue("provider_id"))
	if err != nil {
		return web.Fail(err)
	}

	catalog, err := upstream.Fetch(r, provider)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(map[string]any{
		"providerId": provider.ID,
		"count":      len(catalog),
		"models":     catalog,
	})
}
