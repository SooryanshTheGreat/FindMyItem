# Database Schema - Find My Item

## Tables

### 1. profiles
- `id` (uuid, primary key, references auth.users)
- `full_name` (text)
- `role` (text: 'MEMBER', 'CUSTODIAN', 'ADMIN')
- `email` (text)
- `created_at` (timestamp)

### 2. items
- `id` (uuid, primary key)
- `type` (text: 'LOST', 'FOUND')
- `category` (text)
- `title` (text)
- `description` (text)
- `color` (text)
- `brand` (text)
- `date_reported` (timestamp)
- `location` (text)
- `image_url` (text, optional)
- `finder_id` (uuid, references profiles)
- `status` (text: 'REPORTED', 'IN_CUSTODY', 'CLAIMED', 'RETURNED', 'DISPOSED')
- `private_details` (text, only for FOUND items)
- `tag_number` (text, unique, for inventory)
- `shelf_location` (text)
- `created_at` (timestamp)

### 3. claims
- `id` (uuid, primary key)
- `item_id` (uuid, references items)
- `claimant_id` (uuid, references profiles)
- `status` (text: 'PENDING', 'APPROVED', 'REJECTED')
- `answers` (text)
- `admin_remarks` (text)
- `created_at` (timestamp)

### 4. handovers
- `id` (uuid, primary key)
- `item_id` (uuid, references items)
- `claim_id` (uuid, references claims)
- `custodian_id` (uuid, references profiles)
- `recipient_id` (uuid, references profiles)
- `handover_code` (text)
- `id_verified` (boolean)
- `timestamp` (timestamp)

### 5. audit_logs
- `id` (uuid, primary key)
- `item_id` (uuid, references items)
- `user_id` (uuid, references profiles)
- `action` (text)
- `previous_status` (text)
- `new_status` (text)
- `remarks` (text)
- `timestamp` (timestamp)

## Enums / Constraints
- Statuses must be strictly enforced.
- Role-based RLS policies.
