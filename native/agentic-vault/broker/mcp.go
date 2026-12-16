package broker

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"slices"

	"agentic-vault/profile"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func (c Client) MCP(ctx context.Context, command []string) error {
	server := mcp.NewServer(&mcp.Implementation{Name: "agentic-vault", Version: "0.1.0"}, &mcp.ServerOptions{Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	descriptions := map[string]string{
		"list":                      "List the routes for this client, including namespace paths.",
		"request":                   "Ask the owner to approve use of a configured route. Never supply a credential.",
		"http":                      "Perform the approved HTTPS GET for a route.",
		"run":                       "Run the owner's fixed command through its approved credential adapter.",
		"permissions":               "Show this client's available routes, effective permissions and pending changes. Times are Unix seconds.",
		"request_permission":        "Propose a change to one listed route. The owner must review it in av approvals. Pending does not grant access. Use vault_request for a single use.",
		"cancel_permission_request": "Cancel this client's pending permission change by request ID. Existing access stays in effect.",
	}
	modes := []string{"ask", "15m", "always", "revoke"}
	for action, description := range descriptions {
		if action == "run" && len(command) == 0 {
			continue
		}
		properties := map[string]any{}
		required := []string{}
		switch action {
		case "list", "permissions":
		case "cancel_permission_request":
			properties["requestId"] = map[string]any{"type": "string", "minLength": 1, "maxLength": 128}
			required = []string{"requestId"}
		default:
			properties["route"] = map[string]any{"type": "string", "maxLength": profile.MaxPath}
			required = []string{"route"}
			if action == "request_permission" {
				properties["mode"] = map[string]any{"type": "string", "enum": modes}
				required = append(required, "mode")
			}
		}
		server.AddTool(&mcp.Tool{Name: "vault_" + action, Description: description, InputSchema: map[string]any{"type": "object", "properties": properties, "required": required, "additionalProperties": false}}, func(ctx context.Context, r *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			var fields map[string]string
			invalid := len(r.Params.Arguments) > profile.MaxPath+128 || len(r.Params.Arguments) > 0 && json.Unmarshal(r.Params.Arguments, &fields) != nil || len(fields) != len(required)
			for _, key := range required {
				if fields[key] == "" || key == "route" && !profile.ValidPath(fields[key]) {
					invalid = true
				}
			}
			if action == "request_permission" && !slices.Contains(modes, fields["mode"]) {
				invalid = true
			}
			if invalid || len(fields["requestId"]) > 128 {
				return &mcp.CallToolResult{IsError: true, Content: []mcp.Content{&mcp.TextContent{Text: "invalid arguments"}}}, nil
			}
			var raw []byte
			switch action {
			case "run":
				raw, _ = json.Marshal(c.Run(ctx, fields["route"], command))
			case "request_permission":
				raw, _ = json.Marshal(c.send(ctx, Request{Action: action, Route: fields["route"], Mode: fields["mode"]}))
			case "cancel_permission_request":
				client := c
				client.RequestID = fields["requestId"]
				raw, _ = json.Marshal(client.Call(ctx, action, ""))
			default:
				raw, _ = json.Marshal(c.Call(ctx, action, fields["route"]))
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(raw)}}}, nil
		})
	}
	return server.Run(ctx, &mcp.StdioTransport{})
}
