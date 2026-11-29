/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
export type UpstreamRiskRecord = {
  id: number
  created_at: number
  request_id: string
  user_id: number
  username: string
  token_id: number
  token_name: string
  channel_id: number
  channel_name: string
  model_name: string
  upstream_model_name: string
  endpoint: string
  status_code: number
  error_code: string
  error_message: string
  client_ip: string
  node_name: string
  capture_complete: boolean
}

export type UpstreamRiskFilters = {
  start_timestamp?: number
  end_timestamp?: number
  user_id?: number
  username?: string
  token_id?: number
  token_name?: string
  channel_id?: number
  model_name?: string
  request_id?: string
  node_name?: string
  client_ip?: string
}

export type UpstreamRiskList = {
  items: UpstreamRiskRecord[]
  total: number
  recording_enabled: boolean
  recorder?: {
    dropped: number
    failed: number
  }
}
