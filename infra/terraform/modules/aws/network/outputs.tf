output "vpc_id" {
  value = aws_vpc.this.id
}

output "private_subnet_ids" {
  value = aws_subnet.private[*].id
}

output "public_subnet_ids" {
  value = aws_subnet.public[*].id
}

output "cidr" {
  value = aws_vpc.this.cidr_block
}

output "size" {
  value = {
    azs          = aws_subnet.private[*].availability_zone
    nat_gateways = length(aws_nat_gateway.this)
  }
}
