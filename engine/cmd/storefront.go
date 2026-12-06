package main

import (
	"net/http"
	"regexp"
	"strings"
)

var (
	countryStorefrontRe = regexp.MustCompile(`^[A-Za-z]{2}$`)
	// Keep accepting bare numeric storefronts for native sessions and API callers.
	routingStorefrontRe = regexp.MustCompile(`^([A-Za-z]{2}|[0-9]{6})$`)
)

func resolveStorefront(explicit, account, fallback string) string {
	if explicit != "" {
		return strings.ToLower(explicit)
	}
	if account != "" {
		return account
	}
	return fallback
}

func requireStorefront(w http.ResponseWriter, sf string) bool {
	switch {
	case sf == "":
		http.Error(w, "storefront unavailable; provide a storefront or sign in", http.StatusBadRequest)
	case !routingStorefrontRe.MatchString(sf):
		http.Error(w, "invalid storefront", http.StatusBadRequest)
	default:
		return true
	}
	return false
}
