package provider

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type AWSKeys struct {
	AccessKeyID     string `json:"AccessKeyId"`
	SecretAccessKey string `json:"SecretAccessKey"`
	SessionToken    string `json:"SessionToken,omitempty"`
}

type AWSOperation struct {
	Service, Region, Bucket string
}

var awsHost = regexp.MustCompile(`^(?:([a-z0-9][a-z0-9-]{1,61}[a-z0-9])\.)?(s3|sts)\.([a-z]{2}(?:-[a-z]+)+-[0-9]+)\.amazonaws\.com$`)
var awsID = regexp.MustCompile(`^[A-Z0-9]{16,128}$`)

func AWSRoute(u *url.URL) (AWSOperation, error) {
	var op AWSOperation
	m := awsHost.FindStringSubmatch(u.Host)
	if m == nil || u.Scheme != "https" || u.User != nil || u.Path != "/" || u.RawPath != "" || u.ForceQuery || u.Fragment != "" {
		return op, ErrInvalid
	}
	op = AWSOperation{Service: m[2], Region: m[3], Bucket: m[1]}
	switch {
	case op.Service == "sts" && op.Bucket == "" && u.RawQuery == "Action=GetCallerIdentity&Version=2011-06-15":
	case op.Service == "s3" && op.Bucket == "" && u.RawQuery == "":
	case op.Service == "s3" && op.Bucket != "" && u.RawQuery == "list-type=2":
	default:
		return AWSOperation{}, ErrInvalid
	}
	return op, nil
}

func ReadAWS(value []byte) (AWSKeys, error) {
	var keys AWSKeys
	decoder := json.NewDecoder(bytes.NewReader(value))
	decoder.DisallowUnknownFields()
	if len(value) > 32<<10 || decoder.Decode(&keys) != nil || decoder.Decode(&struct{}{}) != io.EOF || !awsID.MatchString(keys.AccessKeyID) || len(keys.SecretAccessKey) < 16 || !headerValue(keys.SecretAccessKey) || keys.SessionToken != "" && !headerValue(keys.SessionToken) {
		return AWSKeys{}, ErrInvalid
	}
	return keys, nil
}

func headerValue(value string) bool {
	return len(value) > 0 && len(value) <= 16384 && strings.IndexFunc(value, func(r rune) bool { return r <= 32 || r >= 127 }) < 0
}

func SignAWS(req *http.Request, keys AWSKeys, now time.Time) error {
	op, err := AWSRoute(req.URL)
	if err != nil || req.Method != "GET" || req.Body != nil || req.Host != req.URL.Host {
		return ErrInvalid
	}
	date := now.UTC().Format("20060102T150405Z")
	payload := fmt.Sprintf("%x", sha256.Sum256(nil))
	req.Header.Set("X-Amz-Date", date)
	req.Header.Set("X-Amz-Content-Sha256", payload)
	headers := "host:" + req.URL.Host + "\nx-amz-content-sha256:" + payload + "\nx-amz-date:" + date + "\n"
	signed := "host;x-amz-content-sha256;x-amz-date"
	if keys.SessionToken != "" {
		req.Header.Set("X-Amz-Security-Token", keys.SessionToken)
		headers += "x-amz-security-token:" + keys.SessionToken + "\n"
		signed += ";x-amz-security-token"
	}
	canonical := strings.Join([]string{"GET", "/", req.URL.RawQuery, headers, signed, payload}, "\n")
	scope := []string{date[:8], op.Region, op.Service, "aws4_request"}
	credentialScope := strings.Join(scope, "/")
	toSign := fmt.Sprintf("AWS4-HMAC-SHA256\n%s\n%s\n%x", date, credentialScope, sha256.Sum256([]byte(canonical)))
	key := []byte("AWS4" + keys.SecretAccessKey)
	for _, part := range append(scope, toSign) {
		mac := hmac.New(sha256.New, key)
		clear(key)
		mac.Write([]byte(part))
		key = mac.Sum(nil)
	}
	defer clear(key)
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+keys.AccessKeyID+"/"+credentialScope+", SignedHeaders="+signed+", Signature="+hex.EncodeToString(key))
	return nil
}
