package provider

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net/url"
	"slices"
	"strings"
	"time"
)

var ErrInvalid = errors.New("invalid credential or destination for this adapter")

func ClientCertificate(value []byte, now time.Time) (tls.Certificate, error) {
	pair, err := tls.X509KeyPair(value, value)
	if err != nil {
		return tls.Certificate{}, ErrInvalid
	}
	var previous *x509.Certificate
	for i, der := range pair.Certificate {
		cert, err := x509.ParseCertificate(der)
		if err != nil || now.Before(cert.NotBefore) || !now.Before(cert.NotAfter) || len(cert.UnhandledCriticalExtensions) > 0 {
			return tls.Certificate{}, ErrInvalid
		}
		if len(cert.ExtKeyUsage)+len(cert.UnknownExtKeyUsage) > 0 && !slices.Contains(cert.ExtKeyUsage, x509.ExtKeyUsageClientAuth) && !slices.Contains(cert.ExtKeyUsage, x509.ExtKeyUsageAny) {
			return tls.Certificate{}, ErrInvalid
		}
		if i == 0 {
			if cert.IsCA || cert.KeyUsage != 0 && cert.KeyUsage&x509.KeyUsageDigitalSignature == 0 {
				return tls.Certificate{}, ErrInvalid
			}
			pair.Leaf = cert
		} else if previous.CheckSignatureFrom(cert) != nil {
			return tls.Certificate{}, ErrInvalid
		}
		previous = cert
	}
	return pair, nil
}

func ValidateHTTP(kind string, raw string, value []byte) error {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 2048 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || strings.Contains(raw, "#") || u.ForceQuery || kind != "aws" && u.RawQuery != "" {
		return ErrInvalid
	}
	switch kind {
	case "token", "github":
		if len(value) > 8192 || !headerValue(string(value)) || kind == "github" && u.Host != "api.github.com" {
			return ErrInvalid
		}
	case "aws":
		if _, err := AWSRoute(u); err != nil {
			return err
		}
		_, err = ReadAWS(value)
	case "mtls":
		_, err = ClientCertificate(value, time.Now())
	default:
		return ErrInvalid
	}
	return err
}
