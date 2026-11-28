-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Profiles Table
CREATE TABLE profiles (
    id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
    full_name TEXT,
    email TEXT,
    role TEXT CHECK (role IN ('MEMBER', 'CUSTODIAN', 'ADMIN')) DEFAULT 'MEMBER',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- 2. Items Table
CREATE TABLE items (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    type TEXT CHECK (type IN ('LOST', 'FOUND')) NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    color TEXT,
    brand TEXT,
    date_reported TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    location TEXT,
    image_url TEXT,
    reporter_id UUID REFERENCES profiles(id),
    status TEXT CHECK (status IN ('REPORTED', 'IN_CUSTODY', 'CLAIMED', 'RETURNED', 'DISPOSED')) DEFAULT 'REPORTED',
    private_details TEXT, -- Only visible to certain roles
    tag_number TEXT UNIQUE,
    shelf_location TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- 3. Claims Table
CREATE TABLE claims (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    item_id UUID REFERENCES items(id) ON DELETE CASCADE,
    claimant_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
    status TEXT CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')) DEFAULT 'PENDING',
    answers TEXT, -- Proof of ownership
    admin_remarks TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- 4. Handovers Table
CREATE TABLE handovers (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    item_id UUID REFERENCES items(id) ON DELETE CASCADE,
    claim_id UUID REFERENCES claims(id) ON DELETE CASCADE,
    custodian_id UUID REFERENCES profiles(id),
    recipient_id UUID REFERENCES profiles(id),
    handover_code TEXT NOT NULL,
    id_verified BOOLEAN DEFAULT FALSE,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- 5. Audit Logs Table
CREATE TABLE audit_logs (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    item_id UUID REFERENCES items(id) ON DELETE SET NULL,
    user_id UUID REFERENCES profiles(id),
    action TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT,
    remarks TEXT,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- RLS POLICIES

-- Profiles: Users can read all, but only update their own
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public profiles are viewable by everyone" ON profiles FOR SELECT USING (true);
CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = id);

-- Items: 
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Items are viewable by everyone" ON items FOR SELECT USING (true);
CREATE POLICY "Users can insert items" ON items FOR INSERT WITH CHECK (auth.uid() = reporter_id);
CREATE POLICY "Admins and Custodians can update items" ON items FOR UPDATE USING (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
);

-- Claims:
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Claimants can view own claims" ON claims FOR SELECT USING (auth.uid() = claimant_id);
CREATE POLICY "Admins can view all claims" ON claims FOR SELECT USING (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'ADMIN')
);
CREATE POLICY "Users can insert claims" ON claims FOR INSERT WITH CHECK (auth.uid() = claimant_id);

-- Audit Logs:
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view audit logs" ON audit_logs FOR SELECT USING (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'ADMIN')
);
