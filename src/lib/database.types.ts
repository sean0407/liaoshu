export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "activity_pages": {
                  Row: {
                    "blocked_at": string | null,"content": NonNullable<Json>,"created_at": string,"ends_at": string | null,"id": string,"line_channel_id": string | null,"locale": string,"search_listed": boolean,"slug": string,"status": string,"tags": (string)[],"title": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_at"?: string | null,"content": NonNullable<Json>,"created_at"?: string,"ends_at"?: string | null,"id"?: string,"line_channel_id"?: string | null,"locale"?: string,"search_listed"?: boolean,"slug": string,"status"?: string,"tags"?: (string)[],"title": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "blocked_at"?: string | null,"content"?: NonNullable<Json>,"created_at"?: string,"ends_at"?: string | null,"id"?: string,"line_channel_id"?: string | null,"locale"?: string,"search_listed"?: boolean,"slug"?: string,"status"?: string,"tags"?: (string)[],"title"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "activity_pages_line_channel_fk"
      columns: ["workspace_id","line_channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "activity_pages_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_answers": {
                  Row: {
                    "answer": string,"channel_id": string,"contact_id": string,"created_at": string,"id": string,"question": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer": string,"channel_id": string,"contact_id": string,"created_at"?: string,"id"?: string,"question": string,"workspace_id": string
                  }
                  Update: {
                    "answer"?: string,"channel_id"?: string,"contact_id"?: string,"created_at"?: string,"id"?: string,"question"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_answers_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_answers_contact_id_fkey"
      columns: ["contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_answers_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_budget": {
                  Row: {
                    "month": string,"spent_microusd": number,"warned_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "month": string,"spent_microusd"?: number,"warned_at"?: string | null
                  }
                  Update: {
                    "month"?: string,"spent_microusd"?: number,"warned_at"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"ai_drafts": {
                  Row: {
                    "asked_at": string,"body": string,"channel_id": string,"contact_id": string,"created_at": string,"id": string,"question": string,"reason": string,"reply_to": string,"topic": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "asked_at": string,"body": string,"channel_id": string,"contact_id": string,"created_at"?: string,"id"?: string,"question": string,"reason": string,"reply_to": string,"topic"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "asked_at"?: string,"body"?: string,"channel_id"?: string,"contact_id"?: string,"created_at"?: string,"id"?: string,"question"?: string,"reason"?: string,"reply_to"?: string,"topic"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_drafts_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_drafts_contact_id_fkey"
      columns: ["contact_id"]
isOneToOne: true
      referencedRelation: "contacts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_drafts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_usage_log": {
                  Row: {
                    "cache_read_tokens": number,"cache_write_tokens": number,"channel_id": string | null,"cost_microusd": number,"created_at": string,"feature": string,"id": number,"input_tokens": number,"model": string,"outcome": string,"output_tokens": number,"simulated": boolean,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cache_read_tokens"?: number,"cache_write_tokens"?: number,"channel_id"?: string | null,"cost_microusd"?: number,"created_at"?: string,"feature"?: string,"id"?: never,"input_tokens": number,"model": string,"outcome": string,"output_tokens": number,"simulated": boolean,"workspace_id": string
                  }
                  Update: {
                    "cache_read_tokens"?: number,"cache_write_tokens"?: number,"channel_id"?: string | null,"cost_microusd"?: number,"created_at"?: string,"feature"?: string,"id"?: never,"input_tokens"?: number,"model"?: string,"outcome"?: string,"output_tokens"?: number,"simulated"?: boolean,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_usage_log_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_usage_log_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"broadcast_recipients": {
                  Row: {
                    "attempts": number,"batch": number,"broadcast_id": string,"contact_point_id": string,"first_tried_at": string | null,"sending_at": string | null,"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"batch": number,"broadcast_id": string,"contact_point_id": string,"first_tried_at"?: string | null,"sending_at"?: string | null,"status"?: string,"workspace_id": string
                  }
                  Update: {
                    "attempts"?: number,"batch"?: number,"broadcast_id"?: string,"contact_point_id"?: string,"first_tried_at"?: string | null,"sending_at"?: string | null,"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "broadcast_recipients_contact_point_id_fkey"
      columns: ["contact_point_id"]
isOneToOne: false
      referencedRelation: "contact_points"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "broadcast_recipients_workspace_id_broadcast_id_fkey"
      columns: ["workspace_id","broadcast_id"]
isOneToOne: false
      referencedRelation: "broadcasts"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"broadcasts": {
                  Row: {
                    "address": string | null,"body": string,"bounced": number,"button": Json | null,"channel_id": string | null,"complained": number,"created_at": string,"created_by": string | null,"error": string | null,"failed": number,"finished_at": string | null,"id": string,"kind": string,"reply_to": string | null,"sent": number,"status": string,"subject": string | null,"tag": string | null,"total": number,"touched_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"body": string,"bounced"?: number,"button"?: Json | null,"channel_id"?: string | null,"complained"?: number,"created_at"?: string,"created_by"?: string | null,"error"?: string | null,"failed"?: number,"finished_at"?: string | null,"id": string,"kind": string,"reply_to"?: string | null,"sent"?: number,"status"?: string,"subject"?: string | null,"tag"?: string | null,"total": number,"touched_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "address"?: string | null,"body"?: string,"bounced"?: number,"button"?: Json | null,"channel_id"?: string | null,"complained"?: number,"created_at"?: string,"created_by"?: string | null,"error"?: string | null,"failed"?: number,"finished_at"?: string | null,"id"?: string,"kind"?: string,"reply_to"?: string | null,"sent"?: number,"status"?: string,"subject"?: string | null,"tag"?: string | null,"total"?: number,"touched_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "broadcasts_workspace_id_channel_id_fkey"
      columns: ["workspace_id","channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "broadcasts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_hits": {
                  Row: {
                    "campaign_id": string,"comment_id": string,"completed_at": string | null,"contact_id": string,"created_at": string,"dedupe_key": string,"id": string,"post_id": string | null,"usage_charged": boolean,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"comment_id": string,"completed_at"?: string | null,"contact_id": string,"created_at"?: string,"dedupe_key": string,"id"?: string,"post_id"?: string | null,"usage_charged"?: boolean,"workspace_id": string
                  }
                  Update: {
                    "campaign_id"?: string,"comment_id"?: string,"completed_at"?: string | null,"contact_id"?: string,"created_at"?: string,"dedupe_key"?: string,"id"?: string,"post_id"?: string | null,"usage_charged"?: boolean,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_hits_workspace_id_campaign_id_fkey"
      columns: ["workspace_id","campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaign_hits_workspace_id_contact_id_fkey"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaign_hits_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"campaigns": {
                  Row: {
                    "channel_id": string,"created_at": string,"dm_text": string,"ends_at": string | null,"exclude_keywords": (string)[],"flow_id": string | null,"id": string,"keywords": (string)[],"match_mode": string,"min_mentions": number,"name": string,"once_per_user": boolean,"page_id": string | null,"post_ids": (string)[],"post_scope": string,"public_replies": (string)[],"public_reply_enabled": boolean,"starts_at": string | null,"status": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel_id": string,"created_at"?: string,"dm_text"?: string,"ends_at"?: string | null,"exclude_keywords"?: (string)[],"flow_id"?: string | null,"id"?: string,"keywords"?: (string)[],"match_mode"?: string,"min_mentions"?: number,"name": string,"once_per_user"?: boolean,"page_id"?: string | null,"post_ids"?: (string)[],"post_scope"?: string,"public_replies"?: (string)[],"public_reply_enabled"?: boolean,"starts_at"?: string | null,"status"?: string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "channel_id"?: string,"created_at"?: string,"dm_text"?: string,"ends_at"?: string | null,"exclude_keywords"?: (string)[],"flow_id"?: string | null,"id"?: string,"keywords"?: (string)[],"match_mode"?: string,"min_mentions"?: number,"name"?: string,"once_per_user"?: boolean,"page_id"?: string | null,"post_ids"?: (string)[],"post_scope"?: string,"public_replies"?: (string)[],"public_reply_enabled"?: boolean,"starts_at"?: string | null,"status"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaigns_page_fk"
      columns: ["workspace_id","page_id"]
isOneToOne: false
      referencedRelation: "activity_pages"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaigns_workspace_id_channel_id_fkey"
      columns: ["workspace_id","channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "campaigns_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaigns_workspace_id_flow_id_fkey"
      columns: ["workspace_id","flow_id"]
isOneToOne: false
      referencedRelation: "flows"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"channel_grants": {
                  Row: {
                    "channel_id": string,"fb_user_id": string,"granted_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel_id": string,"fb_user_id": string,"granted_at"?: string
                  }
                  Update: {
                    "channel_id"?: string,"fb_user_id"?: string,"granted_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channel_grants_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    }
                  ]
                },"channel_secrets": {
                  Row: {
                    "access_token_enc": string,"channel_id": string,"meta": NonNullable<Json>,"token_expires_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_token_enc": string,"channel_id": string,"meta"?: NonNullable<Json>,"token_expires_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "access_token_enc"?: string,"channel_id"?: string,"meta"?: NonNullable<Json>,"token_expires_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channel_secrets_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: true
      referencedRelation: "channels"
      referencedColumns: ["id"]
    }
                  ]
                },"channels": {
                  Row: {
                    "ai_auto": boolean,"ai_enabled": boolean,"ai_handoff_keywords": (string)[],"ai_knowledge": string,"ai_persona": string,"avatar_url": string | null,"created_at": string,"external_id": string,"id": string,"mode": string,"name": string,"platform": string,"status": string,"status_detail": string | null,"username": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_auto"?: boolean,"ai_enabled"?: boolean,"ai_handoff_keywords"?: (string)[],"ai_knowledge"?: string,"ai_persona"?: string,"avatar_url"?: string | null,"created_at"?: string,"external_id": string,"id"?: string,"mode"?: string,"name": string,"platform": string,"status"?: string,"status_detail"?: string | null,"username"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "ai_auto"?: boolean,"ai_enabled"?: boolean,"ai_handoff_keywords"?: (string)[],"ai_knowledge"?: string,"ai_persona"?: string,"avatar_url"?: string | null,"created_at"?: string,"external_id"?: string,"id"?: string,"mode"?: string,"name"?: string,"platform"?: string,"status"?: string,"status_detail"?: string | null,"username"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channels_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"contact_links": {
                  Row: {
                    "claim_hash": string | null,"claimed_at": string | null,"contact_id": string,"created_at": string,"id": string,"page_id": string,"token_hash": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claim_hash"?: string | null,"claimed_at"?: string | null,"contact_id": string,"created_at"?: string,"id"?: string,"page_id": string,"token_hash": string,"workspace_id": string
                  }
                  Update: {
                    "claim_hash"?: string | null,"claimed_at"?: string | null,"contact_id"?: string,"created_at"?: string,"id"?: string,"page_id"?: string,"token_hash"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "contact_links_workspace_id_contact_id_fkey"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "contact_links_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "contact_links_workspace_id_page_id_fkey"
      columns: ["workspace_id","page_id"]
isOneToOne: false
      referencedRelation: "activity_pages"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"contact_points": {
                  Row: {
                    "contact_id": string | null,"created_at": string,"id": string,"kind": string,"opted_out_at": string | null,"person_id": string,"stop_reason": string | null,"value": string,"value_key": string,"verified_at": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "contact_id"?: string | null,"created_at"?: string,"id"?: string,"kind": string,"opted_out_at"?: string | null,"person_id": string,"stop_reason"?: string | null,"value": string,"value_key": string,"verified_at"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "contact_id"?: string | null,"created_at"?: string,"id"?: string,"kind"?: string,"opted_out_at"?: string | null,"person_id"?: string,"stop_reason"?: string | null,"value"?: string,"value_key"?: string,"verified_at"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "contact_points_contact_fk"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "contact_points_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "contact_points_workspace_id_person_id_fkey"
      columns: ["workspace_id","person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"contacts": {
                  Row: {
                    "channel_id": string,"created_at": string,"display_name": string | null,"email": string | null,"email_id": string | null,"external_user_id": string,"fields": NonNullable<Json>,"flow_state": Json | null,"flow_version": number,"friend_changed_at": string | null,"id": string,"is_follower": boolean | null,"last_inbound_at": string | null,"needs_human": boolean,"person_id": string | null,"phone": string | null,"tags": (string)[],"updated_at": string,"username": string | null,"waiting_notified_at": string | null,"waiting_reason": string | null,"waiting_retry_at": string | null,"waiting_since": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel_id": string,"created_at"?: string,"display_name"?: string | null,"email"?: string | null,"email_id"?: string | null,"external_user_id": string,"fields"?: NonNullable<Json>,"flow_state"?: Json | null,"flow_version"?: number,"friend_changed_at"?: string | null,"id"?: string,"is_follower"?: boolean | null,"last_inbound_at"?: string | null,"needs_human"?: boolean,"person_id"?: string | null,"phone"?: string | null,"tags"?: (string)[],"updated_at"?: string,"username"?: string | null,"waiting_notified_at"?: string | null,"waiting_reason"?: string | null,"waiting_retry_at"?: string | null,"waiting_since"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "channel_id"?: string,"created_at"?: string,"display_name"?: string | null,"email"?: string | null,"email_id"?: string | null,"external_user_id"?: string,"fields"?: NonNullable<Json>,"flow_state"?: Json | null,"flow_version"?: number,"friend_changed_at"?: string | null,"id"?: string,"is_follower"?: boolean | null,"last_inbound_at"?: string | null,"needs_human"?: boolean,"person_id"?: string | null,"phone"?: string | null,"tags"?: (string)[],"updated_at"?: string,"username"?: string | null,"waiting_notified_at"?: string | null,"waiting_reason"?: string | null,"waiting_retry_at"?: string | null,"waiting_since"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "contacts_person_fk"
      columns: ["workspace_id","person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "contacts_workspace_id_channel_id_fkey"
      columns: ["workspace_id","channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "contacts_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"data_deletion_requests": {
                  Row: {
                    "channels_deleted": number,"code": string,"completed_at": string | null,"created_at": string,"fb_user_id": string,"id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channels_deleted"?: number,"code": string,"completed_at"?: string | null,"created_at"?: string,"fb_user_id": string,"id"?: string,"status"?: string
                  }
                  Update: {
                    "channels_deleted"?: number,"code"?: string,"completed_at"?: string | null,"created_at"?: string,"fb_user_id"?: string,"id"?: string,"status"?: string
                  }
                  Relationships: [
                    
                  ]
                },"dm_rules": {
                  Row: {
                    "channel_id": string,"created_at": string,"flow_id": string,"id": string,"keywords": (string)[],"match_mode": string,"name": string,"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel_id": string,"created_at"?: string,"flow_id": string,"id"?: string,"keywords"?: (string)[],"match_mode"?: string,"name": string,"status"?: string,"workspace_id": string
                  }
                  Update: {
                    "channel_id"?: string,"created_at"?: string,"flow_id"?: string,"id"?: string,"keywords"?: (string)[],"match_mode"?: string,"name"?: string,"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "dm_rules_workspace_id_channel_id_fkey"
      columns: ["workspace_id","channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "dm_rules_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "dm_rules_workspace_id_flow_id_fkey"
      columns: ["workspace_id","flow_id"]
isOneToOne: false
      referencedRelation: "flows"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"email_pauses": {
                  Row: {
                    "notified_at": string | null,"paused_at": string,"reason": string,"released_at": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "notified_at"?: string | null,"paused_at"?: string,"reason": string,"released_at"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "notified_at"?: string | null,"paused_at"?: string,"reason"?: string,"released_at"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "email_pauses_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"flows": {
                  Row: {
                    "created_at": string,"definition": NonNullable<Json>,"id": string,"name": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"definition"?: NonNullable<Json>,"id"?: string,"name": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"definition"?: NonNullable<Json>,"id"?: string,"name"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "flows_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"limit_notices": {
                  Row: {
                    "created_at": string,"kind": string,"month": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"kind": string,"month": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"kind"?: string,"month"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "limit_notices_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"messages": {
                  Row: {
                    "attempts": number,"body": string,"campaign_id": string | null,"channel_id": string,"contact_id": string,"created_at": string,"direction": string,"error": string | null,"external_id": string | null,"id": string,"kind": string,"payload": NonNullable<Json>,"result": string | null,"result_note": string | null,"sending_at": string | null,"sent_at": string | null,"source": string,"status": string,"unsure": boolean,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"body"?: string,"campaign_id"?: string | null,"channel_id": string,"contact_id": string,"created_at"?: string,"direction": string,"error"?: string | null,"external_id"?: string | null,"id"?: string,"kind": string,"payload"?: NonNullable<Json>,"result"?: string | null,"result_note"?: string | null,"sending_at"?: string | null,"sent_at"?: string | null,"source"?: string,"status"?: string,"unsure"?: boolean,"workspace_id": string
                  }
                  Update: {
                    "attempts"?: number,"body"?: string,"campaign_id"?: string | null,"channel_id"?: string,"contact_id"?: string,"created_at"?: string,"direction"?: string,"error"?: string | null,"external_id"?: string | null,"id"?: string,"kind"?: string,"payload"?: NonNullable<Json>,"result"?: string | null,"result_note"?: string | null,"sending_at"?: string | null,"sent_at"?: string | null,"source"?: string,"status"?: string,"unsure"?: boolean,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_workspace_id_channel_id_fkey"
      columns: ["workspace_id","channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "messages_workspace_id_contact_id_fkey"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "messages_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"page_draw_winners": {
                  Row: {
                    "draw_id": string,"id": string,"page_id": string,"person_id": string | null,"position": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "draw_id": string,"id"?: string,"page_id": string,"person_id"?: string | null,"position": number,"workspace_id": string
                  }
                  Update: {
                    "draw_id"?: string,"id"?: string,"page_id"?: string,"person_id"?: string | null,"position"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "page_draw_winners_workspace_id_draw_id_fkey"
      columns: ["workspace_id","draw_id"]
isOneToOne: false
      referencedRelation: "page_draws"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "page_draw_winners_workspace_id_page_id_fkey"
      columns: ["workspace_id","page_id"]
isOneToOne: false
      referencedRelation: "activity_pages"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "page_draw_winners_workspace_id_person_id_fkey"
      columns: ["workspace_id","person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"page_draws": {
                  Row: {
                    "drawn_at": string,"drawn_by": string | null,"id": string,"kind": string,"page_id": string,"pool": number,"prize": string,"requested": number,"rules": string,"winner_tag": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "drawn_at"?: string,"drawn_by"?: string | null,"id": string,"kind": string,"page_id": string,"pool": number,"prize": string,"requested": number,"rules": string,"winner_tag": string,"workspace_id": string
                  }
                  Update: {
                    "drawn_at"?: string,"drawn_by"?: string | null,"id"?: string,"kind"?: string,"page_id"?: string,"pool"?: number,"prize"?: string,"requested"?: number,"rules"?: string,"winner_tag"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "page_draws_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "page_draws_workspace_id_page_id_fkey"
      columns: ["workspace_id","page_id"]
isOneToOne: false
      referencedRelation: "activity_pages"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"page_entries": {
                  Row: {
                    "answers": NonNullable<Json>,"browser_hash": string | null,"confirmed_at": string | null,"consent_text": string,"contact_id": string | null,"created_at": string,"email": string | null,"email_key": string | null,"gift": Json | null,"id": string,"line_code_at": string | null,"line_code_hash": string | null,"line_code_used_at": string | null,"line_consent_text": string | null,"line_contact_id": string | null,"page_id": string,"person_id": string | null,"tags": (string)[],"token_hash": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answers"?: NonNullable<Json>,"browser_hash"?: string | null,"confirmed_at"?: string | null,"consent_text": string,"contact_id"?: string | null,"created_at"?: string,"email"?: string | null,"email_key"?: string | null,"gift"?: Json | null,"id"?: string,"line_code_at"?: string | null,"line_code_hash"?: string | null,"line_code_used_at"?: string | null,"line_consent_text"?: string | null,"line_contact_id"?: string | null,"page_id": string,"person_id"?: string | null,"tags"?: (string)[],"token_hash"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "answers"?: NonNullable<Json>,"browser_hash"?: string | null,"confirmed_at"?: string | null,"consent_text"?: string,"contact_id"?: string | null,"created_at"?: string,"email"?: string | null,"email_key"?: string | null,"gift"?: Json | null,"id"?: string,"line_code_at"?: string | null,"line_code_hash"?: string | null,"line_code_used_at"?: string | null,"line_consent_text"?: string | null,"line_contact_id"?: string | null,"page_id"?: string,"person_id"?: string | null,"tags"?: (string)[],"token_hash"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "page_entries_contact_fk"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "page_entries_line_contact_fk"
      columns: ["workspace_id","line_contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "page_entries_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "page_entries_workspace_id_page_id_fkey"
      columns: ["workspace_id","page_id"]
isOneToOne: false
      referencedRelation: "activity_pages"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "page_entries_workspace_id_person_id_fkey"
      columns: ["workspace_id","person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"page_reports": {
                  Row: {
                    "created_at": string,"detail": string,"id": string,"page_id": string,"reason": string,"reporter": string,"resolved_at": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"detail"?: string,"id"?: string,"page_id": string,"reason": string,"reporter": string,"resolved_at"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"detail"?: string,"id"?: string,"page_id"?: string,"reason"?: string,"reporter"?: string,"resolved_at"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "page_reports_workspace_id_page_id_fkey"
      columns: ["workspace_id","page_id"]
isOneToOne: false
      referencedRelation: "activity_pages"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"people": {
                  Row: {
                    "created_at": string,"display_name": string | null,"first_reachable_at": string | null,"id": string,"source": string | null,"source_page_id": string | null,"tags": (string)[],"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string | null,"first_reachable_at"?: string | null,"id"?: string,"source"?: string | null,"source_page_id"?: string | null,"tags"?: (string)[],"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string | null,"first_reachable_at"?: string | null,"id"?: string,"source"?: string | null,"source_page_id"?: string | null,"tags"?: (string)[],"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "people_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "people_workspace_id_source_page_id_fkey"
      columns: ["workspace_id","source_page_id"]
isOneToOne: false
      referencedRelation: "activity_pages"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"platform_admins": {
                  Row: {
                    "created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"push_devices": {
                  Row: {
                    "auth": string,"created_at": string,"endpoint": string,"id": string,"p256dh": string,"session_hash": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth": string,"created_at"?: string,"endpoint": string,"id"?: string,"p256dh": string,"session_hash": string,"user_id": string
                  }
                  Update: {
                    "auth"?: string,"created_at"?: string,"endpoint"?: string,"id"?: string,"p256dh"?: string,"session_hash"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"rate_limits": {
                  Row: {
                    "count": number,"key": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "count": number,"key": string,"window_start": string
                  }
                  Update: {
                    "count"?: number,"key"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"usage_counters": {
                  Row: {
                    "count": number,"kind": string,"month": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "count"?: number,"kind": string,"month": string,"workspace_id": string
                  }
                  Update: {
                    "count"?: number,"kind"?: string,"month"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usage_counters_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"usage_events": {
                  Row: {
                    "created_at": string,"key": string,"kind": string,"month": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"key": string,"kind": string,"month": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"key"?: string,"kind"?: string,"month"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usage_events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"webhook_events": {
                  Row: {
                    "attempts": number,"channel_external_id": string,"claimed_at": string | null,"created_at": string,"dedupe_key": string,"error": string | null,"from_id": string | null,"id": string,"kind": string,"payload": NonNullable<Json>,"platform": string,"processed_at": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"channel_external_id": string,"claimed_at"?: string | null,"created_at"?: string,"dedupe_key": string,"error"?: string | null,"from_id"?: string | null,"id"?: string,"kind": string,"payload": NonNullable<Json>,"platform": string,"processed_at"?: string | null,"status"?: string
                  }
                  Update: {
                    "attempts"?: number,"channel_external_id"?: string,"claimed_at"?: string | null,"created_at"?: string,"dedupe_key"?: string,"error"?: string | null,"from_id"?: string | null,"id"?: string,"kind"?: string,"payload"?: NonNullable<Json>,"platform"?: string,"processed_at"?: string | null,"status"?: string
                  }
                  Relationships: [
                    
                  ]
                },"workspace_members": {
                  Row: {
                    "created_at": string,"role": string,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"role"?: string,"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"role"?: string,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_members_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "ai_paused": boolean,"created_at": string,"created_by": string,"id": string,"last_used_at": string,"mail_address": string | null,"name": string,"plan": string,"suspended_at": string | null,"suspended_reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_paused"?: boolean,"created_at"?: string,"created_by": string,"id"?: string,"last_used_at"?: string,"mail_address"?: string | null,"name": string,"plan"?: string,"suspended_at"?: string | null,"suspended_reason"?: string | null
                  }
                  Update: {
                    "ai_paused"?: boolean,"created_at"?: string,"created_by"?: string,"id"?: string,"last_used_at"?: string,"mail_address"?: string | null,"name"?: string,"plan"?: string,"suspended_at"?: string | null,"suspended_reason"?: string | null
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "comment_log": {
                  Row: {
                    "body": string,"campaign_id": string | null,"can_retry": boolean | null,"channel_id": string,"contact_id": string,"created_at": string,"id": string,"note": string | null,"post_id": string | null,"private_error": string | null,"private_status": string | null,"public_error": string | null,"public_status": string | null,"state": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "messages_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_workspace_id_channel_id_fkey"
      columns: ["workspace_id","channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "messages_workspace_id_contact_id_fkey"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "messages_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "account_close":
{ Args: { "p_password": string,"p_session": string }; Returns: string
                           },
"account_confirm":
{ Args: { "p_browser": string,"p_kind": string,"p_session": string,"p_token": string }; Returns: string
                           },
"account_erase":
{ Args: { "p_user": string }; Returns: boolean
                           },
"account_forget":
{ Args: { "p_user": string }; Returns: undefined
                           },
"account_new_link":
{ Args: { "p_browser": string,"p_email": string,"p_kind": string,"p_token": string }; Returns: boolean
                           },
"account_purge":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"account_session":
{ Args: { "p_session": string }; Returns: {
              "can_reset": boolean,"email": string,"user_id": string
            }[]
                           },
"account_set_password":
{ Args: { "p_password": string,"p_session": string }; Returns: string
                           },
"account_sign_in":
{ Args: { "p_email": string,"p_password": string,"p_session": string }; Returns: string
                           },
"account_sign_out":
{ Args: { "p_session": string }; Returns: undefined
                           },
"account_sign_up":
{ Args: { "p_browser": string,"p_email": string,"p_password": string,"p_source"?: string,"p_token": string }; Returns: string
                           },
"account_two_step":
{ Args: { "p_session": string }; Returns: {
              "can_reset": boolean,"codes_left": number,"email": string,"enabled": boolean,"pending": boolean,"secret_enc": string,"user_id": string
            }[]
                           },
"account_two_step_disable":
{ Args: { "p_code": string,"p_password": string,"p_session": string,"p_step": number }; Returns: string
                           },
"account_two_step_enable":
{ Args: { "p_codes": (string)[],"p_secret_enc": string,"p_session": string,"p_step": number }; Returns: string
                           },
"account_two_step_pass":
{ Args: { "p_code": string,"p_session": string,"p_step": number }; Returns: string
                           },
"account_two_step_start":
{ Args: { "p_password": string,"p_secret_enc": string,"p_session": string }; Returns: string
                           },
"accounts_closing":
{ Args: { "p_limit": number }; Returns: {
              "channels": Json,"closing_at": string,"email": string,"user_id": string
            }[]
                           },
"activate_campaign":
{ Args: { "p_campaign": string,"p_limit": number,"p_workspace": string }; Returns: boolean
                           },
"ai_usage_summary":
{ Args: { "p_since": string }; Returns: {
              "cache_read_tokens": number,"cache_write_tokens": number,"calls": number,"input_tokens": number,"model": string,"output_tokens": number,"simulated": boolean
            }[]
                           },
"broadcast_audience":
{ Args: { "p_channel": string,"p_kind": string,"p_tag": string,"p_workspace": string }; Returns: {
              "contact_point_id": string,"person_id": string
            }[]
                           },
"claim_broadcast_batch":
{ Args: { "p_daily"?: number,"p_kind": string }; Returns: {
              "attempts": number,"batch": number,"broadcast_id": string,"contact_point_ids": (string)[],"first_tried_at": string,"recipients": (string)[]
            }[]
                           },
"claim_contact_link":
{ Args: { "p_claim_hash": string,"p_slug": string,"p_token_hash": string }; Returns: string
                           },
"claim_limit_notices":
{ Args: { "p_limits": Json,"p_month": string }; Returns: {
              "kind": string,"owners": (string)[],"workspace_id": string
            }[]
                           },
"claim_message_batch":
{ Args: { "p_first": string,"p_limit": number }; Returns: {
              "attempts": number,
"body": string,
"campaign_id": string | null,
"channel_id": string,
"contact_id": string,
"created_at": string,
"direction": string,
"error": string | null,
"external_id": string | null,
"id": string,
"kind": string,
"payload": NonNullable<Json>,
"result": string | null,
"result_note": string | null,
"sending_at": string | null,
"sent_at": string | null,
"source": string,
"status": string,
"unsure": boolean,
"workspace_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "messages"
        isOneToOne: false
        isSetofReturn: true
      } },
"claim_next_message":
{ Args: { "p_contact": string }; Returns: {
              "attempts": number,
"body": string,
"campaign_id": string | null,
"channel_id": string,
"contact_id": string,
"created_at": string,
"direction": string,
"error": string | null,
"external_id": string | null,
"id": string,
"kind": string,
"payload": NonNullable<Json>,
"result": string | null,
"result_note": string | null,
"sending_at": string | null,
"sent_at": string | null,
"source": string,
"status": string,
"unsure": boolean,
"workspace_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "messages"
        isOneToOne: false
        isSetofReturn: true
      } },
"claim_waiting_notices":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"claim_webhook_event":
{ Args: { "p_id": string }; Returns: {
              "attempts": number,
"channel_external_id": string,
"claimed_at": string | null,
"created_at": string,
"dedupe_key": string,
"error": string | null,
"from_id": string | null,
"id": string,
"kind": string,
"payload": NonNullable<Json>,
"platform": string,
"processed_at": string | null,
"status": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "webhook_events"
        isOneToOne: false
        isSetofReturn: true
      } },
"confirm_broadcast_batch":
{ Args: { "p_batch": number,"p_broadcast": string }; Returns: (string)[]
                           },
"confirm_line_entry":
{ Args: { "p_at": string,"p_code_hash": string,"p_contact": string }; Returns: {
              "entry_id": string,"result": string
            }[]
                           },
"confirm_page_entry":
{ Args: { "p_slug": string,"p_token_hash": string }; Returns: {
              "page_id": string,"result": string
            }[]
                           },
"consume_usage":
{ Args: { "p_key"?: string,"p_kind": string,"p_limit": number,"p_month": string,"p_workspace": string }; Returns: boolean
                           },
"contact_of_claim":
{ Args: { "p_claim_hash": string,"p_slug": string }; Returns: {
              "contact_id": string,"name": string,"platform": string
            }[]
                           },
"create_broadcast":
{ Args: { "p_address"?: string,"p_batch": number,"p_body": string,"p_button": Json,"p_channel": string,"p_expected": number,"p_id": string,"p_kind": string,"p_limit"?: number,"p_reply_to"?: string,"p_since"?: string,"p_subject": string,"p_tag": string,"p_user": string,"p_workspace": string }; Returns: {
              "result": string,"total": number
            }[]
                           },
"create_workspace":
{ Args: { "p_name": string }; Returns: string
                           },
"delete_contact":
{ Args: { "p_contact": string,"p_workspace": string }; Returns: string
                           },
"delete_person":
{ Args: { "p_person": string,"p_workspace": string }; Returns: boolean
                           },
"draw_pool":
{ Args: { "p_page": string,"p_workspace": string }; Returns: number
                           },
"draw_winners":
{ Args: { "p_after": string,"p_draw": string,"p_page": string,"p_user": string,"p_workspace": string }; Returns: {
              "result": string,"winners": number
            }[]
                           },
"erased_sent":
{ Args: { "p_batches": (number)[] }; Returns: undefined
                           },
"erased_waiting":
{ Args: { "p_batches": number }; Returns: {
              "batch": number,"items": (string)[]
            }[]
                           },
"fan_data":
{ Args: { "p_contact": string,"p_email_key": string }; Returns: Json
                           },
"fan_erase":
{ Args: { "p_contact": string,"p_email_key": string,"p_workspace": string }; Returns: string
                           },
"fan_rename":
{ Args: { "p_contact": string,"p_email_key": string,"p_name": string,"p_workspace": string }; Returns: boolean
                           },
"fan_stop":
{ Args: { "p_contact": string,"p_email_key": string,"p_workspace": string }; Returns: boolean
                           },
"fan_subjects":
{ Args: { "p_contact": string,"p_email_key": string }; Returns: {
              "contact_id": string,"person_id": string,"workspace_id": string
            }[]
                           },
"fan_summary":
{ Args: { "p_since": string,"p_workspace": string }; Returns: Json
                           },
"finish_ai_call":
{ Args: { "p_actual": number,"p_log": Json,"p_month": string,"p_reserved": number,"p_warn": number }; Returns: boolean
                           },
"finish_broadcast_batch":
{ Args: { "p_batch": number,"p_broadcast": string,"p_error": string,"p_result": string }; Returns: undefined
                           },
"finish_campaign_hit":
{ Args: { "p_hit": string,"p_messages": (string)[] }; Returns: undefined
                           },
"finish_waiting_notices":
{ Args: { "p_contacts": (string)[],"p_lease": string,"p_sent": boolean }; Returns: undefined
                           },
"finish_webhook_event":
{ Args: { "p_campaign": string,"p_error": string,"p_event": string,"p_note": string,"p_status": string }; Returns: undefined
                           },
"hit_rate_limit":
{ Args: { "p_key": string,"p_max": number,"p_window_seconds": number }; Returns: boolean
                           },
"is_member":
{ Args: { "ws": string }; Returns: boolean
                           },
"is_platform_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_workspace_admin":
{ Args: { "ws": string }; Returns: boolean
                           },
"last_backup":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"launch_facts":
{ Args: Record<PropertyKey, never>; Returns: {
              "admins": number,"admins_two_step": number,"backup_at": string
            }[]
                           },
"line_fan":
{ Args: { "p_at": string,"p_contact": string,"p_friend": boolean }; Returns: undefined
                           },
"live_page_limit":
{ Args: { "p_plan": string }; Returns: number
                           },
"mark_waiting":
{ Args: { "p_at": string,"p_contact": string,"p_hold_seconds"?: number,"p_reason": string }; Returns: undefined
                           },
"merge_people":
{ Args: { "p_from": string,"p_into": string }; Returns: boolean
                           },
"monthly_emails":
{ Args: { "p_since": string,"p_workspace": string }; Returns: number
                           },
"ops_alerts":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"page_entry_counts":
{ Args: { "p_workspace": string }; Returns: {
              "page_id": string,"total": number
            }[]
                           },
"page_room":
{ Args: { "p_month": string,"p_workspace": string }; Returns: {
              "entries": number,"fans": number
            }[]
                           },
"platform_admin_emails":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"platform_admin_state":
{ Args: { "p_user": string }; Returns: string
                           },
"platform_funnel":
{ Args: { "p_since": string }; Returns: {
              "activity": number,"fan": number,"live": number,"signups": number,"source": string,"verified": number
            }[]
                           },
"platform_summary":
{ Args: { "p_since": string }; Returns: {
              "active_week": number,"ai_microusd": number,"new_fans": number,"new_week": number,"workspaces": number
            }[]
                           },
"platform_workspaces":
{ Args: { "p_limit": number,"p_offset": number,"p_query": string,"p_since": string }; Returns: {
              "activity": boolean,"ai_microusd": number,"ai_replies": number,"auto_reply": boolean,"channel": boolean,"created_at": string,"emails": number,"entries": number,"fan": boolean,"fans": number,"id": string,"last_used": string,"name": string,"new_fans": number,"open_pages": number,"owners": (string)[],"plan": string,"suspended_at": string,"total": number,"triggers": number
            }[]
                           },
"purge_rate_limits":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"record_email_event":
{ Args: { "p_at": string,"p_broadcast": string,"p_email_key": string,"p_event": string,"p_point": string }; Returns: string
                           },
"release_rate_limits":
{ Args: { "p_keys": (string)[],"p_window_starts": (string)[] }; Returns: undefined
                           },
"release_usage":
{ Args: { "p_key"?: string,"p_kind": string,"p_month": string,"p_workspace": string }; Returns: undefined
                           },
"report_page":
{ Args: { "p_detail": string,"p_reason": string,"p_reporter": string,"p_slug": string }; Returns: string
                           },
"reserve_ai_budget":
{ Args: { "p_amount": number,"p_limit": number,"p_month": string }; Returns: boolean
                           },
"retry_comment":
{ Args: { "p_message": string,"p_workspace": string }; Returns: {
              "contact_id": string,"event_id": string,"result": string
            }[]
                           },
"save_ai_draft":
{ Args: { "p_asked_at": string,"p_body": string,"p_contact": string,"p_question": string,"p_reason": string,"p_reply_to": string,"p_topic": string }; Returns: undefined
                           },
"save_push_device":
{ Args: { "p_auth": string,"p_endpoint": string,"p_p256dh": string,"p_session": string,"p_user": string }; Returns: undefined
                           },
"search_people":
{ Args: { "p_query": string,"p_workspace": string }; Returns: {
              "created_at": string,
"display_name": string | null,
"first_reachable_at": string | null,
"id": string,
"source": string | null,
"source_page_id": string | null,
"tags": (string)[],
"updated_at": string,
"workspace_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "people"
        isOneToOne: false
        isSetofReturn: true
      } },
"send_inbox_reply":
{ Args: { "p_body": string,"p_contact": string,"p_draft": string,"p_learn_question": string,"p_workspace": string }; Returns: boolean
                           },
"send_public_reply":
{ Args: { "p_body": string,"p_contact": string,"p_message": string,"p_workspace": string }; Returns: string
                           },
"set_ops_alert":
{ Args: { "p_failing": boolean,"p_name": string }; Returns: undefined
                           },
"set_page_blocked":
{ Args: { "p_blocked": boolean,"p_page": string }; Returns: boolean
                           },
"set_suspended":
{ Args: { "p_reason": string,"p_workspace": string }; Returns: boolean
                           },
"settle_broadcast":
{ Args: { "p_broadcast": string }; Returns: undefined
                           },
"setup_steps":
{ Args: { "p_workspace": string }; Returns: {
              "activity": boolean,"auto_reply": boolean,"channel": boolean,"fan": boolean
            }[]
                           },
"stop_broadcast":
{ Args: { "p_broadcast": string,"p_error": string,"p_workspace": string }; Returns: undefined
                           },
"take_rate_limits":
{ Args: { "p_keys": (string)[],"p_maxes": (number)[],"p_windows": (number)[] }; Returns: {
              "exceeded": number,"window_starts": (string)[]
            }[]
                           },
"unsubscribe":
{ Args: { "p_point": string }; Returns: undefined
                           },
"workspace_owner_emails":
{ Args: { "p_workspace": string }; Returns: string[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
