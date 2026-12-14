// Package apperr provides HTTP errors whose message is safe to show.
package apperr

// APIError is an HTTP error with a client-safe message.
type APIError struct {
	Status  int
	Message string
}

func (e *APIError) Error() string { return e.Message }

// StatusCode lets Laravel render the error with its HTTP status.
func (e *APIError) StatusCode() int { return e.Status }

// New returns an APIError with the given status and message.
func New(status int, message string) error {
	return &APIError{Status: status, Message: message}
}
