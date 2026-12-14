package models

import (
	"go.laravel.com/web"

	"app/serializers"
	"app/services"
)

func Index(r *web.Request) *web.Response {
	items, err := services.ListModels(r)
	if err != nil {
		return web.Fail(err)
	}

	out := make([]serializers.Model, 0, len(items))
	for _, item := range items {
		out = append(out, serializers.ModelJSON(item))
	}

	return web.JSON(out)
}

func Show(r *web.Request) *web.Response {
	item, err := services.GetModel(r, r.PathValue("model_id"))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.ModelJSON(item))
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[services.ModelCreate]()
	if err != nil {
		return web.Fail(err)
	}

	item, err := services.CreateModel(r, form)
	if err != nil {
		return web.Fail(err)
	}

	return web.Created(serializers.ModelJSON(item))
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[services.ModelUpdate]()
	if err != nil {
		return web.Fail(err)
	}

	item, err := services.UpdateModel(r, r.PathValue("model_id"), form)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.ModelJSON(item))
}

func Destroy(r *web.Request) *web.Response {
	if err := services.DeleteModel(r, r.PathValue("model_id")); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}
