export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      app_admins: {
        Row: {
          added_at: string
          profile_id: string
        }
        Insert: {
          added_at?: string
          profile_id: string
        }
        Update: {
          added_at?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_admins_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "app_admins_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "app_admins_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shared_registrations: {
        Row: { id: string; season_id: string; first_player: string; second_player: string; ended_at: string | null }
        Insert: never
        Update: never
        Relationships: []
      }
      league_reminders: {
        Row: { league_id: string; hours_before: number }
        Insert: { league_id: string; hours_before: number }
        Update: { hours_before?: number }
        Relationships: []
      }
      league_members: {
        Row: {
          is_regular: boolean
          is_substitute: boolean
          joined_at: string
          league_id: string
          profile_id: string
          role: string
          role_ack_at: string | null
          role_changed_at: string | null
        }
        Insert: {
          is_regular?: boolean
          is_substitute?: boolean
          joined_at?: string
          league_id: string
          profile_id: string
          role?: string
          role_ack_at?: string | null
          role_changed_at?: string | null
        }
        Update: {
          is_regular?: boolean
          is_substitute?: boolean
          joined_at?: string
          league_id?: string
          profile_id?: string
          role?: string
          role_ack_at?: string | null
          role_changed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "league_members_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "league_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "league_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      league_sessions: {
        Row: {
          canceled_at: string | null
          created_at: string
          date_time: string
          id: string
          latitude: number | null
          location: string
          location_detail: string | null
          longitude: number | null
          season_id: string
          sequence: number
          table_rule: 'balanced' | 'pack' | 'full'
          sub_location_preview: string | null
          time_zone: string | null
        }
        Insert: {
          canceled_at?: string | null
          created_at?: string
          date_time: string
          id?: string
          latitude?: number | null
          location: string
          location_detail?: string | null
          longitude?: number | null
          season_id: string
          sequence: number
          table_rule?: 'balanced' | 'pack' | 'full'
          sub_location_preview?: string | null
          time_zone?: string | null
        }
        Update: {
          canceled_at?: string | null
          created_at?: string
          date_time?: string
          id?: string
          latitude?: number | null
          location?: string
          location_detail?: string | null
          longitude?: number | null
          season_id?: string
          sequence?: number
          table_rule?: 'balanced' | 'pack' | 'full'
          sub_location_preview?: string | null
          time_zone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "league_sessions_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      leagues: {
        Row: {
          archived_at: string | null
          color: string
          created_at: string
          created_by: string
          id: string
          invite_token: string
          is_public: boolean
          max_members: number | null
          name: string
        }
        Insert: {
          archived_at?: string | null
          color?: string
          created_at?: string
          created_by: string
          id?: string
          invite_token?: string
          is_public?: boolean
          max_members?: number | null
          name: string
        }
        Update: {
          archived_at?: string | null
          color?: string
          created_at?: string
          created_by?: string
          id?: string
          invite_token?: string
          is_public?: boolean
          max_members?: number | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "leagues_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "leagues_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "leagues_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      match_players: {
        Row: {
          substitute_seat: boolean
          joined_at: string
          match_id: string
          player_id: string
          score: number | null
          score_updated_at: string | null
          score_updated_by: string | null
        }
        Insert: {
          substitute_seat?: boolean
          joined_at?: string
          match_id: string
          player_id: string
          score?: number | null
          score_updated_at?: string | null
          score_updated_by?: string | null
        }
        Update: {
          substitute_seat?: boolean
          joined_at?: string
          match_id?: string
          player_id?: string
          score?: number | null
          score_updated_at?: string | null
          score_updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "match_players_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "matches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "match_players_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "match_players_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "match_players_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "match_players_score_updated_by_fkey"
            columns: ["score_updated_by"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "match_players_score_updated_by_fkey"
            columns: ["score_updated_by"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "match_players_score_updated_by_fkey"
            columns: ["score_updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      matches: {
        Row: {
          created_at: string
          date_time: string
          host_id: string
          id: string
          latitude: number | null
          league_id: string | null
          location: string
          location_detail: string | null
          longitude: number | null
          pool_slots: number
          needs_sub: boolean
          open_to_guests: boolean
          notes: string | null
          session_id: string | null
          status: string | null
          supplies_provided: boolean | null
          table_number: number | null
          time_zone: string | null
        }
        Insert: {
          created_at?: string
          date_time: string
          host_id: string
          id?: string
          latitude?: number | null
          league_id?: string | null
          location: string
          location_detail?: string | null
          longitude?: number | null
          pool_slots?: number
          needs_sub?: boolean
          open_to_guests?: boolean
          notes?: string | null
          session_id?: string | null
          status?: string | null
          supplies_provided?: boolean | null
          table_number?: number | null
          time_zone?: string | null
        }
        Update: {
          created_at?: string
          date_time?: string
          host_id?: string
          id?: string
          latitude?: number | null
          league_id?: string | null
          location?: string
          location_detail?: string | null
          longitude?: number | null
          pool_slots?: number
          needs_sub?: boolean
          open_to_guests?: boolean
          notes?: string | null
          session_id?: string | null
          status?: string | null
          supplies_provided?: boolean | null
          table_number?: number | null
          time_zone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "matches_host_id_fkey"
            columns: ["host_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "matches_host_id_fkey"
            columns: ["host_id"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "matches_host_id_fkey"
            columns: ["host_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "matches_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "matches_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "league_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "matches_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "session_attendance_summary"
            referencedColumns: ["session_id"]
          },
        ]
      }
      notification_outbox: {
        Row: {
          attempts: number
          created_at: string
          id: string
          kind: string
          pool_available: boolean
          pool_organizer_only: boolean
          pool_receipt: boolean
          pool_claimants: string[] | null
          pool_releases: Json | null
          pool_event: string | null
          pool_message: string | null
          last_error: string | null
          match_id: string | null
          recipient_id: string
          sent_at: string | null
          session_id: string | null
          subject_id: string
        }
        Insert: {
          attempts?: number
          created_at?: string
          id?: string
          kind: string
          pool_available?: boolean
          pool_organizer_only?: boolean
          pool_receipt?: boolean
          pool_claimants?: string[] | null
          pool_releases?: Json | null
          pool_event?: string | null
          pool_message?: string | null
          last_error?: string | null
          match_id?: string | null
          recipient_id: string
          sent_at?: string | null
          session_id?: string | null
          subject_id: string
        }
        Update: {
          attempts?: number
          created_at?: string
          id?: string
          kind?: string
          pool_available?: boolean
          pool_organizer_only?: boolean
          pool_receipt?: boolean
          pool_claimants?: string[] | null
          pool_releases?: Json | null
          pool_event?: string | null
          pool_message?: string | null
          last_error?: string | null
          match_id?: string | null
          recipient_id?: string
          sent_at?: string | null
          session_id?: string | null
          subject_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_outbox_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "matches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "notification_outbox_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "notification_outbox_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "league_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "session_attendance_summary"
            referencedColumns: ["session_id"]
          },
          {
            foreignKeyName: "notification_outbox_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "notification_outbox_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "notification_outbox_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_settings: {
        Row: {
          game_is_on: boolean
          profile_id: string
          someone_drops_out: boolean
          unsubscribe_token: string
          updated_at: string
        }
        Insert: {
          game_is_on?: boolean
          profile_id: string
          someone_drops_out?: boolean
          unsubscribe_token?: string
          updated_at?: string
        }
        Update: {
          game_is_on?: boolean
          profile_id?: string
          someone_drops_out?: boolean
          unsubscribe_token?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_settings_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "notification_settings_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "notification_settings_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_contacts: {
        Row: {
          phone: string | null
          profile_id: string
        }
        Insert: {
          phone?: string | null
          profile_id: string
        }
        Update: {
          phone?: string | null
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_contacts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "profile_contacts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "profile_contacts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          deleted_at: string | null
          experience_level: string | null
          home_latitude: number | null
          home_longitude: number | null
          id: string
          name: string | null
          town: string | null
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          experience_level?: string | null
          home_latitude?: number | null
          home_longitude?: number | null
          id: string
          name?: string | null
          town?: string | null
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          experience_level?: string | null
          home_latitude?: number | null
          home_longitude?: number | null
          id?: string
          name?: string | null
          town?: string | null
        }
        Relationships: []
      }
      seasons: {
        Row: {
          count_substitutes: boolean
          created_at: string
          id: string
          league_id: string
          name: string
          status: string
        }
        Insert: {
          count_substitutes?: boolean
          created_at?: string
          id?: string
          league_id: string
          name: string
          status?: string
        }
        Update: {
          count_substitutes?: boolean
          created_at?: string
          id?: string
          league_id?: string
          name?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "seasons_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      session_attendance: {
        Row: {
          profile_id: string
          session_id: string
          status: string
          updated_at: string
        }
        Insert: {
          profile_id: string
          session_id: string
          status: string
          updated_at?: string
        }
        Update: {
          profile_id?: string
          session_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_attendance_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "session_attendance_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "league_standings"
            referencedColumns: ["player_id"]
          },
          {
            foreignKeyName: "session_attendance_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_attendance_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "league_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_attendance_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "session_attendance_summary"
            referencedColumns: ["session_id"]
          },
        ]
      }
    }
    Views: {
      leaderboard: {
        Row: {
          avatar_url: string | null
          average_placement: number | null
          average_points: number | null
          deleted: boolean | null
          games_played: number | null
          name: string | null
          player_id: string | null
          score_updated_at: string | null
          score_updated_by_name: string | null
          total_points: number | null
          wins: number | null
        }
        Relationships: []
      }
      shared_registration_schedule: {
        Row: { registration_id: string; season_id: string; session_id: string; first_player: string; second_player: string; primary_player: string | null; extra: string; answered: boolean }
        Relationships: []
      }
      shared_registration_score_history: {
        Row: {registration_id:string; season_id:string; session_id:string; sequence:number; date_time:string; first_score:number|null; second_score:number|null; combined_score:number}
        Relationships: []
      }
      season_competition_standings: {
        Row: Database["public"]["Views"]["season_standings"]["Row"] & { shared_player_ids: string[] | null }
        Relationships: []
      }
      season_standings: {
        Row: Database["public"]["Views"]["league_standings"]["Row"] & {
          season_id: string | null
        }
        Relationships: []
      }
      league_standings: {
        Row: {
          avatar_url: string | null
          average_placement: number | null
          average_points: number | null
          deleted: boolean | null
          games_played: number | null
          league_id: string | null
          name: string | null
          player_id: string | null
          score_updated_at: string | null
          score_updated_by_name: string | null
          total_points: number | null
          wins: number | null
        }
        Relationships: [
          {
            foreignKeyName: "league_members_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      pending_notifications: {
        Row: {
          attempts: number | null
          created_at: string | null
          date_time: string | null
          expected_tables: number | null
          going: number | null
          host_name: string | null
          id: string | null
          kind: string | null
          deliverable: boolean | null
          organizer_claims: Json | null
          organizer_releases: Json | null
          remaining_posts: number | null
          pool_can_claim: boolean | null
          pool_seats: number | null
          pool_event: string | null
          pool_message: string | null
          league_name: string | null
          location: string | null
          location_detail: string | null
          recipient_email: string | null
          recipient_name: string | null
          session_id: string | null
          subject_name: string | null
          time_zone: string | null
          unsubscribe_token: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_outbox_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "league_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "session_attendance_summary"
            referencedColumns: ["session_id"]
          },
        ]
      }
      effective_session_regulars: {
        Row: {
          session_id: string
          profile_id: string
          status: string | null
          shared: boolean
          counts_seat: boolean
        }
        Relationships: []
      }
      session_attendance_summary: {
        Row: {
          confirmed: number | null
          expected_tables: number | null
          going: number | null
          is_regular: boolean | null
          no_answer: number | null
          not_going: number | null
          roster: number | null
          session_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      league_interest_notes: {
        Args: Record<never, never>
        Returns: { id: string; league_id: string; league_name: string; player_name: string | null; note: string; reply: string | null; sent: boolean }[]
      }
      league_dues_setup: {
        Args: { p_league: string }
        Returns: { status: string; payee_name: string | null; is_payee: boolean }[]
      }
      claim_league_dues: { Args: { p_league: string }; Returns: undefined }
      season_dues_settings: {
        Args: { p_season: string }
        Returns: { is_on: boolean; has_started: boolean; regular_cents: number | null; early_bird_cents: number | null; early_bird_until: string | null; shared_cents: number | null; substitute_cents: number | null; covers: string | null }[]
      }
      season_dues_roster: {
        Args: { p_season: string }
        Returns: { profile_id: string; name: string | null; kind: string | null; amount_cents: number | null; status: string; paid_twice: boolean; refunded_cents: number; disputed: boolean }[]
      }
      season_unpaid_players: {
        Args: { p_season: string }
        Returns: { session_id: string; profile_id: string; name: string | null; would_play: boolean }[]
      }
      my_season_dues: {
        Args: { p_league: string }
        Returns: { season_id: string; season_name: string; kind: string; amount_cents: number; regular_cents: number | null; early_bird_until: string | null; covers: string; status: string; payee_name: string | null; can_pay: boolean; refunded_cents: number; disputed: boolean }[]
      }
      set_season_dues: {
        Args: { p_season: string; p_regular: number | null; p_early_bird: number | null; p_early_bird_until: string | null; p_shared: number | null; p_substitute: number | null; p_covers: string }
        Returns: undefined
      }
      turn_off_season_dues: { Args: { p_season: string }; Returns: undefined }
      record_season_dues: { Args: { p_season: string; p_profile: string; p_action: string }; Returns: undefined }
      invite_to_league: { Args: { p_league: string; p_email: string }; Returns: string }
      league_invite_list: { Args: { p_league: string }; Returns: { id: string; email: string; invited_at: string }[] }
      league_link_shared: { Args: { p_league: string }; Returns: boolean }
      mark_league_link_shared: { Args: { p_league: string }; Returns: undefined }
      cancel_league_invite: { Args: { p_invite: string }; Returns: undefined }
      my_league_invites: { Args: never; Returns: { id: string; league_id: string; league_name: string; organizer_name: string | null; next_meetup: string | null; dues_cents: number | null; has_dues: boolean; sub_dues_cents: number | null }[] }
      answer_league_invite: { Args: { p_invite: string; p_join: boolean; p_as_substitute?: boolean }; Returns: string }
      send_league_interest: { Args: { p_league: string; p_note: string }; Returns: undefined }
      reply_league_interest: { Args: { p_id: string; p_reply: string }; Returns: undefined }
      withdraw_league_interest: { Args: { p_id: string }; Returns: undefined }
      dismiss_league_interest: { Args: { p_id: string }; Returns: undefined }
      email_invite_state: { Args: { p_invite: string }; Returns: string }
      preview_league_invite: { Args: { p_token: string }; Returns: Json }
      remove_empty_season: { Args: { p_season: string; p_name: string; p_next: string }; Returns: undefined }
      remove_league_member: {
        Args: { p_league_id: string; p_profile_id: string }
        Returns: number
      }
      create_shared_registration: { Args: { p_season_id: string; p_first_player: string; p_second_player: string }; Returns: string }
      remove_shared_registration: { Args: { p_registration_id: string }; Returns: undefined }
      set_shared_registration_attendance: { Args: { p_registration_id: string; p_session_id: string; p_choice: string }; Returns: undefined }
      acknowledge_league_role_change: {
        Args: { p_league: string }
        Returns: undefined
      }
      anonymous_player_name: { Args: { p_profile_id: string }; Returns: string }
      apply_match_scores: {
        Args: { p_match_id: string; p_scores: Json }
        Returns: undefined
      }
      assert_leagues_have_a_successor: { Args: never; Returns: undefined }
      can_read_match: { Args: { p_match_id: string }; Returns: boolean }
      can_read_match_fields: { Args: { p_match_id: string; p_host_id: string; p_league_id: string | null }; Returns: boolean }
      unread_pool_updates: {
        Args: { p_linked_session?: string }
        Returns: {
          notice_id: string
          session_id: string
          season_id: string
          league_id: string
          league_name: string
          date_time: string
          message: string
        }[]
      }
      read_pool_updates: {
        Args: { p_session_id: string; p_notice_id: string }
        Returns: undefined
      }
      change_sub_pool: {
        Args: { p_session_id: string; p_action: string; p_match_id?: string; p_player_id?: string }
        Returns: undefined
      }
      season_sub_pool: { Args: { p_season_id: string }; Returns: Json }
      cancel_league_session: { Args: { p_session_id: string }; Returns: number }
      delete_league: { Args: { p_league_id: string }; Returns: undefined }
      delete_my_account: { Args: never; Returns: undefined }
      drain_notification_outbox: { Args: never; Returns: undefined }
      draw_session_with_rule: { Args: { p_session_id: string; p_rule: string }; Returns: number }
      save_table_moves: { Args: { p_session_id: string; p_before: Json; p_tables: Json }; Returns: number }
      draw_league_session: { Args: { p_session_id: string }; Returns: number }
      enqueue_dropout: {
        Args: { p_match: string; p_session: string; p_subject: string }
        Returns: undefined
      }
      enqueue_match_notice: {
        Args: { p_kind: string; p_match: string; p_subject: string }
        Returns: undefined
      }
      enter_match_scores: {
        Args: { p_match_id: string; p_scores: Json }
        Returns: undefined
      }
      enter_session_scores: {
        Args: { p_scores: Json; p_session_id: string }
        Returns: number
      }
      is_admin: { Args: never; Returns: boolean }
      is_site_health_viewer: { Args: never; Returns: boolean }
      site_health: { Args: never; Returns: Json }
      report_error: { Args: { p_source: string; p_place: string; p_problem: string; p_version: string; p_crash: boolean }; Returns: undefined }
      dismiss_site_check: { Args: { p_check: string; p_dismiss: boolean }; Returns: undefined }
      is_league_member: { Args: { p_league: string }; Returns: boolean }
      is_league_organizer: { Args: { p_league: string }; Returns: boolean }
      join_league_with_token: { Args: { p_token: string; p_as_substitute?: boolean }; Returns: string }
      join_substitute_match: { Args: { p_match_id: string }; Returns: undefined }
      join_public_league: { Args: { p_as_substitute?: boolean; p_league_id: string }; Returns: string }
      league_invite_token: { Args: { p_league_id: string }; Returns: string | null }
      availability_reminder_contacts: {
        Args: { p_session_id: string }
        Returns: { email: string; name: string | null }[]
      }
      league_member_contacts: {
        Args: { p_league_id: string }
        Returns: {
          email: string
          name: string
        }[]
      }
      league_organizer_contact: {
        Args: { p_league_id: string }
        Returns: {
          email: string
          name: string
          phone: string
        }[]
      }
      match_host_contact: {
        Args: { p_match_id: string }
        Returns: {
          email: string
          name: string
          phone: string
        }[]
      }
      match_player_contacts: {
        Args: { p_match_id: string }
        Returns: {
          email: string
          name: string
        }[]
      }
      meetup_recipient_contacts: { Args: { p_session_id: string }; Returns: { email: string; name: string }[] }
      match_seat_limit: { Args: never; Returns: number }
      new_invite_token: { Args: never; Returns: string }
      notifiable_pickup_match: { Args: { p_match: string }; Returns: boolean }
      open_session_to_subs: {
        Args: { p_open: boolean; p_session_id: string }
        Returns: number
      }
      public_substitute_openings: {
        Args: never
        Returns: {
          match_id: string
          date_time: string
          time_zone: string | null
          location_preview: string | null
          seats_left: number
          supplies_provided: boolean | null
        }[]
      }
      publish_session_subs: { Args: { p_session_id: string; p_location_preview: string }; Returns: number }
      reset_league_invite: { Args: { p_league_id: string }; Returns: string }
      public_leagues: {
        Args: never
        Returns: {
          color: string
          created_at: string
          has_dues: boolean
          id: string
          is_member: boolean
          max_members: number
          member_count: number
          name: string
          next_latitude: number
          next_location: string
          next_location_detail: string
          next_longitude: number
          next_meetup: string
          regular_dues_cents: number
          seats_left: number
          sub_dues_cents: number
        }[]
      }
      remove_empty_league_session: { Args: { p_session_id: string }; Returns: undefined }
      set_session_attendance: {
        Args: { p_session_id: string; p_status: string }
        Returns: number
      }
      set_session_seating: {
        Args: { p_session_id: string; p_tables: Json }
        Returns: number
      }
      unsubscribe_by_token: {
        Args: { p_switch: string; p_token: string }
        Returns: boolean
      }
      update_league_session: {
        Args: {
          p_date_time: string
          p_latitude: number
          p_location: string
          p_location_detail: string
          p_longitude: number
          p_session_id: string
          p_time_zone: string
        }
        Returns: number
      }
      wants_notice: {
        Args: { p_kind: string; p_profile: string }
        Returns: boolean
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

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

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
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

