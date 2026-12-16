package broker

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"agentic-vault/internal/provider"
	"agentic-vault/profile"
)

var pullsURL = regexp.MustCompile(`^https://api\.github\.com/repos/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/pulls$`)

func summarizePulls(data []byte) ([]byte, error) {
	var rows []struct {
		Number int    `json:"number"`
		Title  string `json:"title"`
		URL    string `json:"html_url"`
		Draft  bool   `json:"draft"`
		Head   struct {
			Ref string `json:"ref"`
		} `json:"head"`
	}
	if err := json.Unmarshal(data, &rows); err != nil || rows == nil {
		return nil, provider.ErrInvalid
	}
	return json.Marshal(rows)
}

func CommandAdapter(a profile.Access, args []string) string {
	if len(args) == 0 {
		return ""
	}
	program := filepath.Base(args[0])
	if a.SSH != nil {
		if program == "ssh" && len(args) >= 2 && (args[1] == a.SSH.Host || args[1] == a.SSH.User+"@"+a.SSH.Host) {
			return "ssh"
		}
		if program == "git" && len(args) >= 2 && slices.Contains([]string{"ls-remote", "fetch", "pull", "clone"}, args[1]) {
			for _, arg := range args[2:] {
				if strings.HasPrefix(arg, "-") {
					return ""
				}
			}
			return "git"
		}
		return ""
	}
	u, err := url.Parse(a.URL)
	if err != nil {
		return ""
	}
	switch program {
	case "ssh", "git":
		return ""
	case "gh":
		if u.Host != "api.github.com" || a.Kind != "github" && a.Kind != "token" {
			return ""
		}
		if len(args) == 3 && args[1] == "api" && "/"+strings.TrimPrefix(args[2], "/") == u.RequestURI() {
			return "http"
		}
		match := pullsURL.FindStringSubmatch(a.URL)
		if match != nil && len(args) >= 3 && args[1] == "pr" && args[2] == "list" && (len(args) == 3 || len(args) == 5 && (args[3] == "-R" || args[3] == "--repo") && args[4] == match[1]) {
			return "pulls"
		}
	case "aws":
		op, err := provider.AWSRoute(u)
		if err != nil || a.Kind != "aws" {
			return ""
		}
		switch {
		case op.Service == "sts" && slices.Equal(args[1:], []string{"sts", "get-caller-identity"}):
			return "identity"
		case op.Service == "s3" && op.Bucket == "" && (slices.Equal(args[1:], []string{"s3", "ls"}) || slices.Equal(args[1:], []string{"s3api", "list-buckets"})):
			return "buckets"
		case op.Service == "s3" && op.Bucket != "" && len(args) == 4 && args[1] == "s3" && args[2] == "ls" && strings.TrimSuffix(args[3], "/") == "s3://"+op.Bucket:
			return "objects"
		}
	default:
		return "url"
	}
	return ""
}

func awsOutput(operation, body string) (string, error) {
	var response struct {
		XMLName  xml.Name
		Identity *struct{ Account, Arn, UserId string } `xml:"GetCallerIdentityResult"`
		Buckets  []struct{ Name, CreationDate string }  `xml:"Buckets>Bucket"`
		Objects  []struct {
			Key, LastModified string
			Size              int64
		} `xml:"Contents"`
		Truncated    bool   `xml:"IsTruncated"`
		Continuation string `xml:"ContinuationToken"`
	}
	if err := xml.Unmarshal([]byte(body), &response); err != nil {
		return "", err
	}
	var data []byte
	var err error
	switch {
	case operation == "identity" && response.XMLName.Local == "GetCallerIdentityResponse" && response.Identity != nil:
		data, err = json.Marshal(response.Identity)
	case operation == "buckets" && response.XMLName.Local == "ListAllMyBucketsResult" && response.Continuation == "":
		data, err = json.Marshal(response.Buckets)
	case operation == "objects" && response.XMLName.Local == "ListBucketResult" && !response.Truncated:
		data, err = json.Marshal(response.Objects)
	default:
		return "", provider.ErrInvalid
	}
	if string(data) == "null" {
		return "[]", nil
	}
	return string(data), err
}

func (c Client) providerJob(ctx context.Context, route, op string) Job {
	action := "http"
	if op == "pulls" {
		action = op
	}
	result := c.Call(ctx, action, route)
	job := Job{Version: Version, Status: result.Status, ExitCode: -1, Redacted: result.Redacted, Truncated: result.Truncated}
	if result.Status != "ok" {
		return job
	}
	job.BrokerUsed = true
	job.Status = "failed"
	if result.Code < 200 || result.Code >= 300 || result.Redacted || result.Truncated {
		return job
	}
	body := result.Body
	if op != "pulls" && op != "http" {
		var err error
		body, err = awsOutput(op, body)
		if err != nil {
			return job
		}
	}
	if len(body) > maxOutput {
		job.Truncated = true
		return job
	}
	job.Stdout = body
	job.Status = "ok"
	job.ExitCode = 0
	return job
}
